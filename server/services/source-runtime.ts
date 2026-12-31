import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { deleteCredential, getCredential, putCredential } from "../lib/credentials";
import { secretRefsOf, secretRefReadable } from "../lib/secret-access";
import { isSecretRef, resolveSecret } from "../query/connections";
import { json, type Service } from "../router";
import type { SourceRecord } from "./magritte-coordinator";

const prefix = "/magritte-coordinator/api/source-runtime/sources";
const record = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);
const digest = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");
const resolve = (value: unknown, allowed: Set<string>): unknown => {
	if (isSecretRef(value)) return allowed.has(value) ? resolveSecret(value) : value;
	if (Array.isArray(value)) return value.map((entry) => resolve(entry, allowed));
	if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, resolve(entry, allowed)]));
	return value;
};
const readableRefs = async (sources: SourceRecord[]) => {
	const allowed = new Set<string>();
	const refs = new Set<string>();
	for (const source of sources) secretRefsOf(source.config, refs);
	for (const ref of refs) if (await secretRefReadable(ref)) allowed.add(ref);
	return allowed;
};
const idsOf = (input: unknown) => {
	if (Array.isArray(input)) return input.filter((value): value is string => typeof value === "string");
	if (!record(input)) return [];
	const value = input.sourceIds ?? input.sourceRids ?? input.sources;
	if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string");
	if (record(value)) return Object.keys(value);
	return Object.keys(input).filter((key) => typeof input[key] === "object");
};
const policies = (source: SourceRecord) => {
	const value = source.config.validNetworkEgressPolicies ?? source.config.networkEgressPolicyRids ?? source.config.egressPolicyRids;
	return Array.isArray(value) ? value.filter((rid): rid is string => typeof rid === "string") : [];
};
const parameters = (allowed: Set<string>) => (source: SourceRecord) => resolve(source.config.connectionParameters ?? source.config, allowed);
const credentials = (allowed: Set<string>) => (source: SourceRecord) => resolve(source.config.credentials ?? source.config.credential ?? {}, allowed);
const loadSources = async () => new Map(((await kvGet<SourceRecord[]>("magritte-coordinator", "sources")) ?? []).map((source) => [source.rid, source] as const));
const ownedSource = (sources: Map<string, SourceRecord>, sourceId: string) => {
	const source = sources.get(sourceId);
	if (!source) return resourceNotFound(undefined, { sourceId });
	if (source.createdBy !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
	return source;
};
const viewSources = (sources: SourceRecord[], view: (source: SourceRecord) => unknown) => Object.fromEntries(sources.map((source) => [source.rid, view(source)]));
const issueProxyToken = async (sourceIds: string[], trust: string) => {
	const token = crypto.randomUUID();
	const expiresAt = new Date(Date.now() + 300_000).toISOString();
	await putCredential("source-runtime-proxy", token, { sourceIds, trust, userId: currentUser().id, expiresAt });
	await kvSet("source-runtime", `${currentUser().id}:${trust}`, { sourceIds, token, expiresAt });
	return token;
};
const validateGrant = (sourceId: string, value: unknown) => {
	if (!record(value) || typeof value.accessKey !== "string" || typeof value.secret !== "string") return false;
	const grant = getCredential<{ sourceRid: string; userId: string; secretDigest: string; expiresAt: string }>("external-system-access", value.accessKey);
	return !!grant && grant.sourceRid === sourceId && grant.userId === currentUser().id && Date.parse(grant.expiresAt) > Date.now() && grant.secretDigest === digest(value.secret);
};

const consume = async (value: unknown) => {
	if (record(value) && typeof value.accessKey === "string") await deleteCredential("external-system-access", value.accessKey);
};

export default {
	name: "source-runtime",
	prefix,
	async handle({ method, path, body }) {
		const route = path.slice(prefix.length);
		const single = /^\/([^/]+)\/connection-parameters\/getForJobs$/.exec(route);
		if (single && method === "POST") {
			const sourceId = decodeURIComponent(single[1]);
			const input = await body();
			const source = ownedSource(await loadSources(), sourceId);
			if (source instanceof Response) return source;
			const grant = record(input) && record(input.oneTimeAccessKeyAndSecretPair) ? input.oneTimeAccessKeyAndSecretPair : input;
			if (!validateGrant(sourceId, grant)) return permissionDenied();
			await consume(grant);
			return json(parameters(await readableRefs([source]))(source));
		}
		const bulk = /^\/(connection-parameters|proxy-tokens|resolved-credentials)(?:\/(getFor[A-Za-z]+))?\/bulk$/.exec(route);
		if (!bulk || method !== "PUT") return undefined;
		const [kind, mode] = [bulk[1], bulk[2]];
		if (kind === "connection-parameters" && !["getForJobs", "getForHighTrustEnv", "getForScopedToken", "getForUserSession"].includes(mode)) return undefined;
		if (kind === "proxy-tokens" && !["getForHighTrustEnv", "getForLowTrustEnv"].includes(mode)) return undefined;
		if (kind === "resolved-credentials" && mode) return undefined;
		const input = await body();
		const ids = idsOf(input);
		if (!ids.length) return invalidArgument();
		const jobs = kind === "connection-parameters" && mode === "getForJobs";
		const registry = await loadSources();
		const supplied = record(input) && record(input.sources) ? input.sources : {};
		if (jobs && ids.some((id) => !validateGrant(id, supplied[id]))) return permissionDenied();
		const sources: SourceRecord[] = [];
		for (const id of ids) {
			const source = ownedSource(registry, id);
			if (source instanceof Response) return source;
			sources.push(source);
		}
		const allowed = await readableRefs(sources);
		if (jobs) {
			const result = viewSources(sources, parameters(allowed));
			for (const id of ids) await consume(supplied[id]);
			const validNetworkEgressPolicies = [...new Set(sources.flatMap(policies))];
			const generate = record(input) && input.generateEgressProxyToken === true;
			return json({ sourceConnectionParameters: result, validNetworkEgressPolicies, egressProxyToken: generate ? await issueProxyToken(ids, "jobs") : null });
		}
		if (kind === "connection-parameters") return json(viewSources(sources, parameters(allowed)));
		if (kind === "resolved-credentials") return json(viewSources(sources, credentials(allowed)));
		const trust = bulk[2] === "getForHighTrustEnv" ? "high" : "low";
		const tokens = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await issueProxyToken([id], trust)])));
		return json(tokens);
	},
} satisfies Service;
