import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { getKind, listKinds } from "../lib/connectors";
import { currentUser } from "../lib/current-user";
import { assertCanCreateSources } from "../lib/source-creation-settings";
import { now, resources } from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import { dataConnectionExtracts, runExtract, runsOf, saveSources, sources, type SourceRecord } from "./magritte-coordinator";

const prefix = "/ai-fde/api/data-connections";
const invalid = () => invalidArgument();
const missing = (sourceId: string) => resourceNotFound("Magritte:SourceNotFound", { sourceId });
const sourceBody = (input: Record<string, unknown>) => {
	const wrapped = input.source;
	return wrapped && typeof wrapped === "object" && !Array.isArray(wrapped) ? wrapped as Record<string, unknown> : input;
};
const publicConfig = (source: SourceRecord) => {
	const secrets = new Set(getKind(source.sourceType)?.configFields.filter((field) => field.secret).map((field) => field.key));
	return Object.fromEntries(Object.entries(source.config).filter(([key]) => !secrets.has(key)));
};
const visibleSource = async (source: SourceRecord) =>
	(currentUser().isAdmin || source.createdBy === currentUser().id) &&
	(!source.parentRid || (await authorize(source.parentRid, READ)).allowed);
const viewSource = (source: SourceRecord) => ({
	sourceId: source.rid,
	name: source.name,
	description: source.description,
	parentRid: source.parentRid,
	type: "nativeMagritteSource",
	nativeMagritteSource: { rid: source.rid, sourceRid: source.rid, sourceType: source.sourceType, config: publicConfig(source) },
	createdAt: source.createdAt,
	updatedAt: source.updatedAt,
});
const syncView = (rid: string) => {
	const extract = dataConnectionExtracts().find((item) => item.rid === rid);
	if (!extract) return undefined;
	const lastRun = runsOf(rid).at(-1);
	return { syncId: rid, rid, name: extract.name, sourceId: extract.sourceRid, datasetRid: extract.datasetRid, status: lastRun?.status ?? "PENDING", lastRun: lastRun ?? null };
};
const idsOf = (input: unknown, singular: string, plural: string) => {
	if (!input || typeof input !== "object" || Array.isArray(input)) return [];
	const value = input as Record<string, unknown>;
	const ids = value[plural] ?? value[singular];
	return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : typeof ids === "string" ? [ids] : undefined;
};
const page = <T>(values: T[], input: Record<string, unknown>, key: string) => {
	const offset = Math.max(0, Number(input.pageToken) || 0);
	const size = Math.max(1, Math.min(500, Number(input.pageSize) || 100));
	return { [key]: values.slice(offset, offset + size), nextPageToken: offset + size < values.length ? String(offset + size) : null };
};

const handle = async ({ path, method, body }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (rest === "/available-sources" && method === "GET") {
		const availableSources = listKinds().map((kind) => ({ type: kind.id, name: kind.name, description: kind.description }));
		return json({ availableSources, sources: availableSources });
	}
	if (rest === "/default-namespace" && method === "GET") {
		const root = resources.find((resource) => resource.type === "compass-folder" && resource.parent === null && resource.rid === "ri.compass.main.folder.0") ??
			resources.find((resource) => resource.type === "compass-folder" && resource.parent === null);
		if (!root) return missing("default namespace");
		await assertAccess(root.rid, READ);
		return json({ namespaceRid: root.rid, rid: root.rid });
	}
	if (rest === "/source" && method === "PUT") {
		await assertCanCreateSources();
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
		const value = sourceBody(input);
		if (typeof value.parentRid === "string") await assertAccess(value.parentRid, WRITE);
		const stamp = now();
		const record: SourceRecord = {
			rid: `ri.magritte.main.source.${crypto.randomUUID()}`,
			name: String(value.name ?? value.displayName ?? "Untitled source"),
			description: String(value.description ?? ""),
			parentRid: typeof value.parentRid === "string" ? value.parentRid : null,
			sourceType: String(value.sourceType ?? value.type ?? "directory"),
			config: value.config && typeof value.config === "object" ? value.config as Record<string, unknown> : value,
			agentRids: Array.isArray(value.agentRids) ? value.agentRids.map(String) : [],
			createdBy: currentUser().id,
			createdAt: stamp,
			updatedAt: stamp,
		};
		sources.push(record);
		await saveSources();
		return json(viewSource(record));
	}
	const sourceMatch = rest.match(/^\/source\/([^/]+)$/);
	if (sourceMatch && ["PUT", "DELETE"].includes(method)) {
		const sourceId = decodeURIComponent(sourceMatch[1]);
		const index = sources.findIndex((source) => source.rid === sourceId);
		if (index < 0) return missing(sourceId);
		const existing = sources[index];
		if (existing.parentRid) await assertAccess(existing.parentRid, WRITE);
		if (existing.createdBy !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
		if (method === "DELETE") {
			sources.splice(sources.indexOf(existing), 1);
			await saveSources();
			return new Response(null, { status: 204 });
		}
		const input = await body();
		if (!input || typeof input !== "object" || Array.isArray(input)) return invalid();
		const value = sourceBody(input);
		const source = existing;
		if (typeof value.name === "string") source.name = value.name;
		if (typeof value.description === "string") source.description = value.description;
		if (typeof value.sourceType === "string") source.sourceType = value.sourceType;
		if (value.config && typeof value.config === "object") source.config = value.config as Record<string, unknown>;
		source.updatedAt = now();
		await saveSources();
		return json(viewSource(source));
	}
	if (["/source", "/source/list"].includes(rest) && method === "POST") {
		const raw = await body();
		const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : Array.isArray(raw) ? { sourceIds: raw } : {};
		const ids = idsOf(input, "sourceId", "sourceIds");
		const candidates = sources.filter((source) => (!ids || ids.includes(source.rid)) && (!input.parentRid || source.parentRid === input.parentRid));
		const visible = await Promise.all(candidates.map(visibleSource));
		const found = candidates.filter((_, index) => visible[index]).map(viewSource);
		return json(rest.endsWith("/list") ? page(found, input, "sources") : { sources: found, values: found });
	}
	if (["/sync", "/sync/list"].includes(rest) && method === "POST") {
		const raw = await body();
		const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : Array.isArray(raw) ? { syncIds: raw } : {};
		const ids = idsOf(input, "syncId", "syncIds");
		const sourceIds = idsOf(input, "sourceId", "sourceIds");
		const candidates = dataConnectionExtracts().filter((extract) => (!ids || ids.includes(extract.rid)) && (!sourceIds || sourceIds.includes(extract.sourceRid)));
		const visible = await Promise.all(candidates.map(async (extract) => {
			const source = sources.find((entry) => entry.rid === extract.sourceRid);
			return { extract, allowed: (source ? await visibleSource(source) : currentUser().isAdmin) && (await authorize(extract.datasetRid, READ)).allowed };
		}));
		const found = visible.filter(({ allowed }) => allowed).map(({ extract }) => syncView(extract.rid));
		return json(rest.endsWith("/list") ? page(found, input, "syncs") : { syncs: found, values: found });
	}
	if (rest === "/sync/actions" && method === "POST") {
		const raw = await body();
		const input = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
		const ids = idsOf(input, "syncId", "syncIds");
		if (!ids?.length) return invalid();
		const action = String(input.action ?? input.type ?? "RUN").toUpperCase();
		if (action !== "RUN" && action !== "TRIGGER") return invalid();
		const results = [];
		for (const syncId of ids) {
			const extract = dataConnectionExtracts().find((item) => item.rid === syncId);
			if (!extract) return resourceNotFound("Magritte:ExtractNotFound", { syncId });
			const source = sources.find((entry) => entry.rid === extract.sourceRid);
			if (!(source ? await visibleSource(source) : currentUser().isAdmin)) return permissionDenied();
			await assertAccess(extract.datasetRid, WRITE);
		}
		for (const syncId of ids) results.push(await runExtract(syncId));
		return json({ results, syncs: ids.map(syncView) });
	}
	return undefined;
};

export default { name: "data-connections", prefix, handle } satisfies Service;
