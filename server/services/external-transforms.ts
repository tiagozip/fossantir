import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { authorize, deniedResponse, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { type Handler, json, type Service } from "../router";
import { functionVersionsOf, getFunctionRecord, getFunctionSpec } from "./function-registry";

type Reference = { transformId: string; version: { major: number; minor?: number; patch?: number } };
type State = { installed: Reference[]; grants: Record<string, Reference[]> };
const namespace = "external-transforms";
const reference = (value: unknown): value is Reference => {
	if (!value || typeof value !== "object") return false;
	const r = value as Reference;
	return typeof r.transformId === "string" && !!r.version && Number.isInteger(r.version.major) && r.version.major >= 0;
};
const versionOf = (r: Reference) => `${r.version.major}.${r.version.minor ?? 0}.${r.version.patch ?? 0}`;
const key = (r: Reference) => `${r.transformId}:${versionOf(r)}`;
const load = async (): Promise<State> => {
	const stored = await kvGet<State>(namespace, "state");
	return { installed: stored?.installed ?? [], grants: Object.assign(Object.create(null), stored?.grants) };
};
const pipelineId = (value: unknown): value is string => typeof value === "string" && value.startsWith("ri.");
const definition = (r: Reference) => {
	const spec = getFunctionSpec(r.transformId, versionOf(r));
	const fn = getFunctionRecord(r.transformId);
	if (!spec || !fn) return undefined;
	return { definition: { ...spec, id: r.transformId, version: r.version, name: fn.displayName, description: fn.description } };
};
const enabled = async (pipelineRid?: string) => {
	const state = await load();
	return (pipelineRid ? state.grants[pipelineRid] ?? [] : state.installed).some((r) => !!definition(r));
};
const handle: Handler = async ({ path, method, body }) => {
	const action = path.replace(/^\/(?:ai-fde|eddie)\/api\/external-transforms\//, "");
	if (method === "GET") {
		if (action === "is-udf-enabled") return json(await enabled());
		const pipeline = action.match(/^([^/]+)\/is-udf-enabled(-v2)?$/);
		if (pipeline) {
			const allowed = await enabled(decodeURIComponent(pipeline[1]));
			return json(pipeline[2] ? { enablementStatus: allowed ? "JAVA_AND_FUNCTION_REGISTRY_ENABLED_WITH_CONTAINERS" : "ALL_UDFS_DISABLED" } : allowed);
		}
		return undefined;
	}
	const input = await body();
	if (!input || typeof input !== "object" || Array.isArray(input)) return invalidArgument();
	if (method === "POST" && (action === "install" || action === "grant-to-pipeline") || method === "DELETE" && action === "delete") {
		const r = input.transform;
		if (!reference(r)) return invalidArgument();
		if (!definition(r)) return resourceNotFound();
		if (action === "grant-to-pipeline") {
			if (!pipelineId(input.pipelineRid)) return invalidArgument();
			const decision = await authorize(input.pipelineRid, WRITE);
			if (!decision.allowed) return deniedResponse(decision);
		} else if (!currentUser().isAdmin) return permissionDenied();
		await migrate();
		await transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
			const state = await load();
			if (action === "delete") {
				state.installed = state.installed.filter((item) => key(item) !== key(r));
				for (const [pipeline, refs] of Object.entries(state.grants)) state.grants[pipeline] = refs.filter((item) => key(item) !== key(r));
			} else {
				if (!state.installed.some((item) => key(item) === key(r))) state.installed.push(r);
				if (action === "grant-to-pipeline") {
					const grants = state.grants[input.pipelineRid] ?? [];
					state.grants[input.pipelineRid] = grants;
					if (!grants.some((item) => key(item) === key(r))) grants.push(r);
				}
			}
			await kvSet(namespace, "state", state);
		});
		return new Response(null, { status: 204 });
	}
	if (method !== "PUT") return undefined;
	const state = await load();
	const pipelineRid = input.scope?.pipeline?.pipelineRid;
	const available = typeof pipelineRid === "string" ? state.grants[pipelineRid] ?? [] : state.installed;
	if (action === "is-granted") {
		if (!reference(input.transform) || typeof input.pipelineRid !== "string") return invalidArgument();
		return json((state.grants[input.pipelineRid] ?? []).some((r) => key(r) === key(input.transform)));
	}
	if (action === "all") return json({ transforms: available.map(definition).filter(Boolean) });
	if (action === "information") {
		if (!Array.isArray(input.transforms) || !input.transforms.every(reference)) return invalidArgument();
		return json({ transforms: input.transforms.filter((r: Reference) => available.some((a) => key(a) === key(r))).map(definition).filter(Boolean) });
	}
	if (action === "versions") {
		if (!Array.isArray(input.transforms) || input.transforms.some((id: unknown) => typeof id !== "string")) return invalidArgument();
		return json({ versions: Object.fromEntries(input.transforms.map((id: string) => [id, (functionVersionsOf(id) ?? []).filter((version) => available.some((r) => r.transformId === id && versionOf(r) === version)).map((version) => {
			const [major, minor, patch] = version.split(".").map(Number);
			return { major, minor, patch };
		})])) });
	}
	if (action === "external-function-search") {
		if (typeof input.query !== "string") return invalidArgument();
		const query = input.query.toLowerCase();
		return json({ transforms: available.map(definition).filter((item) => item && `${item.definition.name} ${item.definition.description}`.toLowerCase().includes(query)) });
	}
	if (action === "installed-functions-for-snapshot") {
		if (!input.snapshot || !Array.isArray(input.snapshot.transforms)) return invalidArgument();
		const requested = input.snapshot.transforms;
		return json({ models: available.filter((r) => requested.some((item: { transformId?: string; transformVersion?: Reference["version"] }) => item.transformId === r.transformId && reference({ transformId: item.transformId, version: item.transformVersion }) && key({ transformId: item.transformId, version: item.transformVersion as Reference["version"] }) === key(r))).map(definition).filter(Boolean) });
	}
	return undefined;
};
const service: Service = { name: "external-transforms", prefix: "/ai-fde/api/external-transforms", handle };
export const eddieExternalTransforms: Service = { name: "eddie-external-transforms", prefix: "/eddie/api/external-transforms", handle };
export default service;
