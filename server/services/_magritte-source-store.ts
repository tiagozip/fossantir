import { kvGet } from "../db";
import { authorize, claimOf, requireWrite } from "../lib/access";
import { assertSecretRefsReadable } from "../lib/secret-access";
import { conflict, invalidArgument, permissionDenied } from "../lib/conjure";
import { isSecretRef, resolveSecret } from "../query/connections";
import { json } from "../router";
import { currentUser } from "../lib/current-user";
import type { SourceRecord } from "./magritte-coordinator";

const record = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);
const idsOf = (value: unknown): string[] => {
	const ids = Array.isArray(value) ? value : record(value) ? value.sourceIds ?? value.sourceRids ?? value.agentIds ?? value.agentRids ?? value.egressPolicyRids : [];
	return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
};
class SecretDenied extends Error {}
const ownedCredentials = async (userId: string) =>
	new Set(((await kvGet<{ credentialId: string; createdBy: string }[]>("magritte-coordinator", "credentials")) ?? []).filter((entry) => entry.createdBy === userId).map((entry) => entry.credentialId));
const mayResolve = (ref: string, userId: string, owned: Set<string>) => {
	const match = /^cred:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.:-]+)$/.exec(ref);
	if (!match) return false;
	if (match[1] === "magritte-credential") return owned.has(match[2]);
	if (match[1] === "connection") return claimOf(`ri.fossantir.main.credential.${match[2]}`)?.createdBy === userId;
	return false;
};
const plaintext = (value: unknown, allow: (ref: string) => boolean): unknown => {
	if (isSecretRef(value)) {
		if (!allow(value)) throw new SecretDenied();
		return resolveSecret(value);
	}
	if (Array.isArray(value)) return value.map((entry) => plaintext(entry, allow));
	if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plaintext(entry, allow)]));
	return value;
};
const configView = (source: SourceRecord) => ({ source: source.config });
const apiNamePattern = /^[A-Za-z][A-Za-z0-9_]*$/;
export const sourceDescription = (source: SourceRecord) => ({ name: source.name, description: source.description, type: source.sourceType, apiName: source.apiName });
export const visibleSources = async (sources: SourceRecord[]) => {
	const readable = new Map<string, boolean>();
	for (const { parentRid } of sources)
		if (parentRid && !readable.has(parentRid)) readable.set(parentRid, (await authorize(parentRid)).allowed);
	return sources.filter((source) => mayChange(source) || (source.parentRid && readable.get(source.parentRid)));
};
const sourceInput = (input: Record<string, unknown>): Record<string, unknown> => {
	const description = record(input.description) ? input.description : undefined;
	const config = record(input.config) && record(input.config.source) ? input.config.source : input.config;
	return {
		...input,
		...description,
		description: description ? description.description : input.description,
		source: input.source ?? config,
		runtimePlatform: input.runtimePlatform ?? input.runtimePlatformRequest,
	};
};
const pcloudAgents = (source: SourceRecord) => {
	const platform = record(source.runtimePlatform) ? source.runtimePlatform : {};
	return platform.type === "cloud" ? source.agentRids : [];
};
const updatePlatform = (source: SourceRecord, input: Record<string, unknown>) => {
	const variant = String(input.type ?? "");
	if (["cloud", "agent", "onPremProxy"].includes(variant)) source.runtimePlatform = input;
	else {
		const kind = variant.includes("ToOnPremProxy") || variant.includes("patchOnPremProxy") ? "onPremProxy" : variant.includes("ToCloud") || variant.includes("patchCloud") ? "cloud" : "agent";
		const value = record(input[variant]) ? input[variant] : input;
		const previous = record(source.runtimePlatform) && record(source.runtimePlatform[kind]) ? source.runtimePlatform[kind] : {};
		source.runtimePlatform = { type: kind, [kind]: { ...previous, ...value } };
	}
	const platform = source.runtimePlatform as Record<string, unknown>;
	const details = record(platform[String(platform.type)]) ? platform[String(platform.type)] : {};
	const assigned = details.agentRids ?? details.agentIds;
	if (Array.isArray(assigned)) source.agentRids = idsOf(assigned);
};

const mayChange = (source: SourceRecord) => currentUser().isAdmin || source.createdBy === currentUser().id;

type Context = {
	method: string;
	segs: string[];
	body: () => Promise<unknown>;
	sources: SourceRecord[];
	saveSources: () => Promise<unknown>;
	createSource: (input: Record<string, unknown>) => Promise<SourceRecord>;
	sourceNotFound: (id: string) => Response;
	referencesId: (value: unknown, id: string) => boolean;
	owns: (source: SourceRecord) => boolean;
};

export const handleSourceStore = async ({ method, segs, body, sources, saveSources, createSource, sourceNotFound, referencesId, owns }: Context): Promise<Response | undefined> => {
	const [, section, id, action, subaction] = segs.map(decodeURIComponent);
	const requested = async (ids: string[], get: (source: SourceRecord) => unknown, restricted = false) => {
		const wanted = sources.filter((source) => ids.includes(source.rid));
		const shown = restricted ? wanted.filter(owns) : await visibleSources(wanted);
		return json(Object.fromEntries(shown.map((source) => [source.rid, get(source)])));
	};
	if (section === "namespaces" && action === "checkSourceApiName" && method === "PUT") {
		const input = await body();
		const apiName = typeof input === "string" ? input : record(input) ? input.apiName : undefined;
		if (typeof apiName !== "string" || !apiNamePattern.test(apiName)) return invalidArgument();
		return json(!sources.some((source) => source.parentRid === id && source.apiName === apiName));
	}
	if (section === "sources") {
		if (method === "GET" && !id) return json(Object.fromEntries(sources.filter(owns).map((source) => [source.rid, configView(source)])));
		if (method !== "POST") return undefined;
		const ids = idsOf(await body());
		if (id === "agents" && !action) {
			const visible = await visibleSources(sources);
			return json(Object.fromEntries(ids.map((agentId) => [agentId, visible.filter((source) => source.agentRids.includes(agentId)).map((source) => source.rid)])));
		}
		if (id === "agents" && action === "bulk") return requested(ids, (source) => source.agentRids);
		if (id === "agents" && action === "pcloud" && subaction === "bulk") return requested(ids, pcloudAgents);
		if (id === "api-names" && action === "bulk") return requested(ids, (source) => source.apiName ?? null);
		if (id === "config" && action === "bulk") return requested(ids, configView, true);
		if (id === "description" && action === "bulk") {
			const visible = await visibleSources(sources.filter((source) => ids.includes(source.rid)));
			return json(Object.fromEntries(visible.map((source) => [source.rid, sourceDescription(source)])));
		}
		if (id === "metadata") return requested(ids, (source) => ({ created: { time: source.createdAt, userId: source.createdBy }, lastModified: { time: source.updatedAt, userId: source.createdBy }, displayOptions: source.displayOptions ?? {} }));
		if (id === "egress-policies") {
			const visible = await visibleSources(sources);
			return json(Object.fromEntries(ids.map((policyId) => [policyId, visible.filter((source) => referencesId(source.config.egressPolicies ?? source.config.egressPolicyRids, policyId)).map((source) => source.rid)])));
		}
		return undefined;
	}
	if (section !== "source") return undefined;
	if (id === "checkCanAddSource" && method === "GET") {
		const limits = await kvGet<{ maxSources?: number }>("magritte-coordinator", "source-limits");
		return json({ canAddSource: sources.length < (limits?.maxSources ?? Number.MAX_SAFE_INTEGER) });
	}
	if ((id === "v2" || id === "v3") && !action && method === "POST") {
		const request = await body();
		if (!record(request)) return invalidArgument();
		const input = sourceInput(request);
		if (typeof input.apiName === "string") {
			if (!apiNamePattern.test(input.apiName)) return invalidArgument();
			if (sources.some((source) => source.apiName === input.apiName && source.parentRid === (input.parentRid ?? null))) return conflict();
		}
		if (typeof input.parentRid === "string") await requireWrite(input.parentRid);
		return json((await createSource(input)).rid);
	}
	if (id === "agent" && action === "extend" && method === "POST") {
		const input = await body();
		if (!record(input)) return invalidArgument();
		const updates = record(input.sources) ? input.sources : input;
		if (sources.some((source) => source.rid in updates && !mayChange(source))) return permissionDenied();
		for (const value of Object.values(updates)) {
			const ids = record(value) ? value.agentIds ?? value.agentRids : value;
			if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id)) return invalidArgument();
		}
		for (const sourceId of Object.keys(updates)) if (!sources.some((source) => source.rid === sourceId)) return sourceNotFound(sourceId);
		if (Object.keys(updates).some((sourceId) => !owns(sources.find((source) => source.rid === sourceId) as SourceRecord))) return permissionDenied();
		for (const [sourceId, value] of Object.entries(updates)) {
			const source = sources.find((entry) => entry.rid === sourceId);
			if (!source) return sourceNotFound(sourceId);
			source.agentRids = [...new Set([...source.agentRids, ...idsOf(value)])];
			source.updatedAt = new Date().toISOString();
		}
		await saveSources();
		return requested(Object.keys(updates), (source) => source.agentRids);
	}
	if (!id || ["v3", "v2"].includes(id)) return undefined;
	const source = sources.find((entry) => entry.rid === id);
	if (!source) return sourceNotFound(id);
	if (method === "GET") {
		if (action === "config") {
			if (!owns(source)) return permissionDenied();
			if (subaction && !source.agentRids.includes(subaction)) return permissionDenied();
			return json(configView(source));
		}
		if (!(await visibleSources([source])).length) return permissionDenied();
		if (action === "description") return json(sourceDescription(source));
		if (action === "agents") return json(subaction === "pcloud" ? pcloudAgents(source) : source.agentRids);
		if (action === "agent") return json(source.agentRids[0] ?? null);
		if (action === "runtimePlatform" && subaction === "v2") return json(source.runtimePlatform ?? { type: "cloud", cloud: {} });
		return undefined;
	}
	if (method === "POST" && action === "v2" && subaction === "getSourceConfigWithPlaintextSecretValues") {
		if (source.createdBy !== currentUser().id) return permissionDenied();
		const user = currentUser();
		const owned = user.isAdmin ? new Set<string>() : await ownedCredentials(user.id);
		try {
			return json(plaintext(configView(source), (ref) => user.isAdmin || mayResolve(ref, user.id, owned)));
		} catch (error) {
			if (error instanceof SecretDenied) return permissionDenied();
			throw error;
		}
	}
	if (!owns(source)) return permissionDenied();
	if (["DELETE", "PUT", "POST"].includes(method) && !mayChange(source)) return permissionDenied();
	if (method === "DELETE") {
		if (!action) sources.splice(sources.indexOf(source), 1);
		else if (action === "agent" && subaction) source.agentRids = source.agentRids.filter((agentId) => agentId !== subaction);
		else return undefined;
		await saveSources();
		return json({});
	}
	if (method !== "PUT" && !(method === "POST" && action === "runtimePlatform" && subaction === "update")) return undefined;
	const input = await body();
	if (!action || action === "config") await assertSecretRefsReadable(input, source.rid);
	if (!action && record(input)) {
		if (typeof input.name === "string") source.name = input.name;
		if (typeof input.description === "string") source.description = input.description;
		if (record(input.source ?? input.config)) source.config = (input.source ?? input.config) as Record<string, unknown>;
	} else if (action === "config" && !subaction && record(input)) source.config = record(input.source) ? input.source : input;
	else if (action === "description") {
		const next = typeof input === "string" ? { description: input } : record(input) ? input : {};
		if (typeof next.description !== "string") return invalidArgument();
		if (typeof next.apiName === "string") {
			if (!apiNamePattern.test(next.apiName)) return invalidArgument();
			if (sources.some((entry) => entry.rid !== id && entry.parentRid === source.parentRid && entry.apiName === next.apiName)) return conflict();
			source.apiName = next.apiName;
		}
		if (typeof next.name === "string" && next.name) source.name = next.name;
		source.description = next.description;
	} else if (action === "api-name") {
		const apiName = typeof input === "string" ? input : record(input) ? input.apiName : undefined;
		if (typeof apiName !== "string" || !apiNamePattern.test(apiName)) return invalidArgument();
		if (sources.some((entry) => entry.rid !== id && entry.parentRid === source.parentRid && entry.apiName === apiName)) return conflict();
		source.apiName = apiName;
	} else if (action === "display-options" && record(input)) source.displayOptions = input;
	else if (action === "runtimePlatform" && record(input)) updatePlatform(source, input);
	else return invalidArgument();
	source.sourceType = String(source.config.type ?? source.sourceType);
	source.updatedAt = new Date().toISOString();
	await saveSources();
	return json({});
};
