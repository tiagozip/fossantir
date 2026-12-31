import { isDeepStrictEqual } from "node:util";
import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { changeApollo, readApollo, type ApolloEntity } from "../lib/apollo-store";
import { decryptSecret, putCredential, rawCredentialRow } from "../lib/credentials";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Obj = Record<string, unknown>;
const record = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
type ServiceState = {
	service: { stackName: string; serviceName: string };
	baseline: Obj;
	config: Obj;
	updatedAt: string;
};
type Restart = { id: string; requestedAt: string; kind: string; target: unknown };
const prefix = "/ai-fde/api/k8s-software-management";
const serviceId = (stackName: string, serviceName: string) => JSON.stringify([stackName, serviceName]);
const services = async () => (await kvGet<Record<string, ServiceState>>("k8s-software-management", "services")) ?? {};
const restarts = async () => (await kvGet<Restart[]>("k8s-software-management", "restarts")) ?? [];
const locator = (value: unknown) => {
	const candidate = record(value);
	const service = record(candidate.service);
	const stackName = candidate.stackName ?? service.stackName;
	const serviceName = candidate.serviceName ?? service.serviceName;
	return typeof stackName === "string" && typeof serviceName === "string" ? { stackName, serviceName } : undefined;
};
const entityView = (entity: ApolloEntity) => ({
	entityId: entity.apolloEntityId,
	apolloEntityId: entity.apolloEntityId,
	service: { stackName: String(entity.config.stackName ?? entity.environmentId), serviceName: String(entity.config.serviceName ?? entity.apolloEntityId) },
	status: entity.status,
	generation: entity.generation,
	pods: Array.isArray(entity.config.pods) ? entity.config.pods : [],
	config: entity.config,
});
const applyUpdate = (current: Obj, update: Obj, baseline: Obj) => {
	if (update.type === "revertFieldToApolloBaseline") {
		const field = record(update.revertFieldToApolloBaseline).field;
		if (typeof field === "string") {
			const next = { ...current };
			if (!Object.hasOwn(baseline, field)) delete next[field];
			else return { ...next, [field]: baseline[field] };
			return next;
		}
	}
	if (update.type === "modifyResourceLimits") return { ...current, ...record(record(update.modifyResourceLimits).overrides) };
	const variant = typeof update.type === "string" ? update[update.type] : undefined;
	return { ...current, ...(variant && typeof variant === "object" ? variant : update) };
};
const appendRestart = (kind: string, target: unknown) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtext('k8s-software-management:restarts'))`;
	const entries = await restarts();
	const item = { id: crypto.randomUUID(), requestedAt: new Date().toISOString(), kind, target };
	await kvSet("k8s-software-management", "restarts", [...entries.slice(-19), item]);
	return item;
});

export default {
	name: "kubernetes-software-management",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (!currentUser().isAdmin) return permissionDenied();
		if (method === "GET" && rest === "/apollo/state") {
			const state = await readApollo();
			return json({ entities: state.entities.map(entityView), plans: state.plans });
		}
		if (method === "GET" && rest === "/nodes") {
			const state = await readApollo();
			const nodes = new Map<string, { nodeName: string; entityIds: string[]; podCount: number }>();
			for (const entity of state.entities) {
				const name = String(entity.config.nodeName ?? entity.config.node ?? entity.playerId);
				const node = nodes.get(name) ?? { nodeName: name, entityIds: [], podCount: 0 };
				node.entityIds.push(entity.apolloEntityId);
				node.podCount += Array.isArray(entity.config.pods) ? entity.config.pods.length : 0;
				nodes.set(name, node);
			}
			return json({ nodes: [...nodes.values()] });
		}
		if (method === "GET" && rest === "/rubix-state") {
			const state = await readApollo();
			const entities = state.entities.map(entityView);
			return json({ entities, nodes: [...new Set(state.entities.map((entity) => String(entity.config.nodeName ?? entity.config.node ?? entity.playerId)))], recentRestarts: (await restarts()).slice(-20) });
		}
		if (method === "PUT" && rest === "/rubix-state/apollo") {
			const input = await body();
			const requested = Array.isArray(input) ? input : input?.entityIds ?? input?.entities ?? [];
			const ids = new Set((Array.isArray(requested) ? requested : []).map((value) => typeof value === "string" ? value : value?.entityId ?? value?.apolloEntityId));
			const state = await readApollo();
			return json({ state: { entities: state.entities.filter((entity) => ids.has(entity.apolloEntityId)).map(entityView) } });
		}
		if (method === "PUT" && rest === "/restart-entity") {
			const input = await body();
			const id = typeof input === "string" ? input : input?.entityId ?? input?.apolloEntityId;
			if (typeof id !== "string") return invalidArgument("Default:InvalidArgument");
			const entity = await changeApollo((state) => {
				const found = state.entities.find((item) => item.apolloEntityId === id);
				if (found) found.generation += 1;
				return found;
			});
			if (!entity) return resourceNotFound("Default:NotFound", { entityId: id });
			return json({ restart: await appendRestart("entity", id), entity: entityView(entity) });
		}
		if (method === "PUT" && rest === "/restart-pods") {
			const input = await body();
			const requested = Array.isArray(input) ? input : input?.podNames ?? input?.pods ?? [];
			const podName = (pod: unknown) => typeof pod === "string" ? pod : record(pod).name ?? record(pod).podName;
			if (!Array.isArray(requested) || !requested.length) return invalidArgument();
			const names = new Set(requested.map(podName));
			if ([...names].some((name) => typeof name !== "string" || !name)) return invalidArgument();
			const affected = await changeApollo((state) => {
				const ids: string[] = [];
				for (const entity of state.entities) {
					const pods = Array.isArray(entity.config.pods) ? entity.config.pods : [];
					if (!pods.some((pod) => names.has(podName(pod)))) continue;
					entity.generation += 1;
					ids.push(entity.apolloEntityId);
				}
				return ids;
			});
			if (!affected.length) return resourceNotFound();
			return json({ restart: await appendRestart("pods", [...names]), affectedEntityIds: affected });
		}
		const secretMatch = rest.match(/^\/secrets\/([^/]+)\/([^/]+)\/(list|set|value)$/);
		if (secretMatch) {
			const stackName = decodeURIComponent(secretMatch[1]);
			const serviceName = decodeURIComponent(secretMatch[2]);
			const scope = `k8s-secret:${serviceId(stackName, serviceName)}`;
			const action = secretMatch[3];
			const names = async () => (await pg`select id from encrypted_credentials where scope = ${scope} order by id`).map((row) => ({ name: String(row.id) }));
			if (method === "GET" && action === "list") return json({ secrets: await names() });
			if (method !== "PUT" || action === "list") return undefined;
			const input = await body();
			if (action === "set") {
				const values = typeof input?.name === "string" ? { [input.name]: input.value } : record(input?.secrets);
				const entries = Object.entries(values);
				if (!entries.length || entries.some(([name, value]) => !name || typeof value !== "string")) return invalidArgument();
				for (const [name, value] of entries) await putCredential(scope, name, value);
				return json({ secrets: await names() });
			}
			const name = input?.name ?? input?.secretName;
			if (typeof name !== "string") return invalidArgument();
			const row = await rawCredentialRow(scope, name);
			if (!row) return resourceNotFound("Default:NotFound", { name });
			return json({ name, value: decryptSecret({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.auth_tag }) }, { headers: { "cache-control": "no-store" } });
		}
		if (rest === "/witchcraft-services" && method === "GET") return json({ services: Object.values(await services()) });
		if (rest === "/witchcraft-services/bulk-lookup-services" && method === "POST") {
			const input = await body();
			const requested = Array.isArray(input) ? input : input?.services ?? [];
			if (!Array.isArray(requested)) return invalidArgument();
			const stored = await services();
			return json({ services: requested.flatMap((value: unknown) => {
				const key = locator(value);
				return key && stored[serviceId(key.stackName, key.serviceName)] ? [stored[serviceId(key.stackName, key.serviceName)]] : [];
			}) });
		}
		if (rest === "/witchcraft-services/local-config-drift" && method === "POST") {
			const input = await body();
			const requested = Array.isArray(input) ? input : input?.services ?? [];
			if (!Array.isArray(requested)) return invalidArgument();
			const stored = await services();
			return json({ services: requested.flatMap((value: unknown) => {
				const key = locator(value);
				const item = key ? stored[serviceId(key.stackName, key.serviceName)] : undefined;
				return item ? [{ service: item.service, driftedFields: Object.keys(item.config).filter((field) => !isDeepStrictEqual(item.config[field], item.baseline[field])) }] : [];
			}) });
		}
		if (rest === "/witchcraft-services/update-service-config" && method === "PUT") {
			const input = await body();
			const key = locator(input);
			if (!key || !input?.update || typeof input.update !== "object") return invalidArgument("Default:InvalidArgument");
			await migrate();
			const item = await transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${"witchcraft:services"}))`;
				const stored = await services();
				const id = serviceId(key.stackName, key.serviceName);
				const apollo = await readApollo();
				const entity = apollo.entities.find((entity) => String(entity.config.stackName ?? entity.environmentId) === key.stackName && String(entity.config.serviceName ?? entity.apolloEntityId) === key.serviceName);
				const baseline = entity?.config ?? {};
				const prior = stored[id] ?? { service: key, baseline, config: baseline, updatedAt: "" };
				const next = { ...prior, config: applyUpdate(prior.config, input.update, prior.baseline), updatedAt: new Date().toISOString() };
				stored[id] = next;
				await kvSet("k8s-software-management", "services", stored);
				return next;
			});
			return json({ service: item });
		}
	},
} satisfies Service;
