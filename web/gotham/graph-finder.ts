import { linkedObjectPage, linkTypes, type Obj, type ObjectType, saved, titleOf } from "./api";
import { matchesGraphQuery, parseGraphQuery } from "./graph-query";
import { graphObjectTypes, searchGraphObjects, type GraphSearchResult } from "./graph-search";

export type GraphImportPayload = { objects: Obj[]; links: { id: string; from: string; to: string; label: string }[] };
type Artifact = { rid: string; name: string; type: string };
export type FinderResult =
	| { kind: "object"; id: string; label: string; typeLabel: string; obj: Obj; type: ObjectType }
	| { kind: "artifact"; id: string; label: string; typeLabel: string; artifact: Artifact; payload: GraphImportPayload }
	| { kind: "link" | "link type"; id: string; label: string; typeLabel: string; payload: GraphImportPayload };

const kinds: Record<string, string> = { "otgraph-otgraph": "graphs", "gaia-map": "maps", dossier: "dossiers", document: "documents", "workbench-board": "boards" };
const names: Record<string, string> = { graphs: "Graph", maps: "Map", dossiers: "Dossier", documents: "Document", boards: "Board" };
const ref = (value: unknown): { type: string; pk: string } | undefined => {
	if (typeof value === "string") {
		const match = /^([^/]+)\/(.+)$/.exec(value);
		return match ? { type: match[1], pk: match[2] } : undefined;
	}
	if (!value || typeof value !== "object") return undefined;
	const item = value as Record<string, unknown>;
	const type = item.type ?? item.__apiName;
	const pk = item.pk ?? item.__primaryKey;
	return typeof type === "string" && typeof pk === "string" ? { type, pk } : undefined;
};
const idOf = (obj: Obj) => `${obj.__apiName}:${obj.__primaryKey}`;
export const artifactRefs = (item: Record<string, unknown>) => {
	const all = [item.object, item.source, ...(Array.isArray(item.objects) ? item.objects : []), ...(Array.isArray(item.nodes) ? item.nodes : []), ...(Array.isArray(item.cards) ? item.cards : []), ...(Array.isArray(item.droppedLayer?.members) ? item.droppedLayer.members : []), ...(Array.isArray(item.annotations) ? item.annotations.flatMap((annotation: { links?: unknown[] }) => annotation.links ?? []) : [])];
	const seen = new Set<string>();
	return all.flatMap((entry) => {
		const parsed = ref(entry);
		if (!parsed || seen.has(`${parsed.type}:${parsed.pk}`)) return [];
		seen.add(`${parsed.type}:${parsed.pk}`);
		return [parsed];
	});
};
const fetchArtifactObject = (type: string, pk: string, signal?: AbortSignal): Promise<Obj> => fetch(`/api/v2/ontologies/fossantir/objects/${encodeURIComponent(type)}/${encodeURIComponent(pk)}`, { credentials: "same-origin", signal }).then((response) => {
	if (!response.ok) throw new Error(`Object unavailable (${response.status})`);
	return response.json() as Promise<Obj>;
});
export const artifactPayload = async (item: Record<string, unknown>, get: (type: string, pk: string, signal?: AbortSignal) => Promise<Obj> = fetchArtifactObject, signal?: AbortSignal): Promise<GraphImportPayload> => {
	const objects = (await Promise.all(artifactRefs(item).map(({ type, pk }) => get(type, pk, signal).catch(() => undefined)))).filter((obj): obj is Obj => !!obj);
	signal?.throwIfAborted();
	const known = new Set(objects.map(idOf));
	const links = (Array.isArray(item.edges) ? item.edges : []).flatMap((entry) => {
		if (!entry || typeof entry !== "object") return [];
		const edge = entry as Record<string, unknown>;
		if (typeof edge.from !== "string" || typeof edge.to !== "string" || !known.has(edge.from) || !known.has(edge.to)) return [];
		const label = typeof edge.label === "string" ? edge.label : "Linked";
		return [{ id: typeof edge.id === "string" ? edge.id : `${edge.from}|${edge.to}|${label}`, from: edge.from, to: edge.to, label }];
	});
	return { objects, links };
};

const defaultApi = {
	objectTypes: graphObjectTypes,
	objects: (query: string, signal: AbortSignal) => searchGraphObjects(query, undefined, signal),
	artifacts: async (query: string, signal: AbortSignal): Promise<Artifact[]> => {
		const response = await fetch("/compass/api/search?limit=500", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: query.replace(/"/g, "").trim(), filter: { trashStatus: "NOT_TRASHED" } }), signal });
		if (!response.ok) throw new Error("Artifact search unavailable");
		return (await response.json() as { result: Artifact }[]).map((hit) => hit.result);
	},
	artifact: (kind: string, id: string) => saved.get(kind, id),
	collections: async () => (await Promise.allSettled(Object.keys(names).map(async (kind) => ({ kind, items: await saved.list(kind) })))).flatMap((entry) => entry.status === "fulfilled" ? [entry.value] : []),
	getObject: fetchArtifactObject,
	links: (type: string) => linkTypes(type, true),
	linked: async (type: string, pk: string, link: string, signal: AbortSignal) => {
		const objects: Obj[] = [];
		const visited = new Set<string>();
		let token: string | undefined;
		do {
			const page = await linkedObjectPage(type, pk, link, token, signal);
			objects.push(...page.data);
			token = page.nextPageToken ?? undefined;
			if (token && visited.has(token)) throw new Error("Repeated link page token");
			if (token) visited.add(token);
		} while (token);
		return objects;
	},
};
type FinderApi = typeof defaultApi;
export const searchGraphFinder = async (query: string, api: FinderApi = defaultApi, signal: AbortSignal = new AbortController().signal, onProgress?: (hits: FinderResult[]) => void): Promise<FinderResult[]> => {
	const groups = parseGraphQuery(query);
	const [objectResults, artifactResults, types, collections] = await Promise.allSettled([api.objects(query, signal), api.artifacts(query, signal), api.objectTypes(), api.collections()]);
	signal.throwIfAborted();
	const objectError = objectResults.status === "rejected" ? objectResults.reason : undefined;
	const objects = objectResults.status === "fulfilled" ? objectResults.value : [];
	const hits: FinderResult[] = objects.map(({ obj, type }: GraphSearchResult) => ({ kind: "object", id: idOf(obj), label: titleOf(obj, type), typeLabel: type.displayName, obj, type }));
	if (hits.length) onProgress?.([...hits]);
	const artifacts = artifactResults.status === "fulfilled" ? artifactResults.value : [];
	const indexed = collections.status === "fulfilled" ? collections.value.flatMap(({ kind, items }) => items.map((item) => ({ kind, item, artifact: { rid: item.id, name: String(item.title ?? item.name ?? "Untitled"), type: Object.entries(kinds).find(([, value]) => value === kind)?.[0] ?? kind } }))) : [];
	const catalog = new Map(indexed.map((entry) => [entry.artifact.rid, entry]));
	const hydration = Promise.allSettled([...new Set([...artifacts.map((artifact) => artifact.rid), ...catalog.keys()])].flatMap((id) => {
		const known = catalog.get(id);
		const artifact = artifacts.find((entry) => entry.rid === id) ?? known?.artifact;
		const kind = artifact && kinds[artifact.type];
		return artifact && kind ? [(known ? Promise.resolve(known.item) : api.artifact(kind, id)).then(async (item) => ({ artifact, kind, payload: await artifactPayload(item, api.getObject, signal) }))] : [];
	}));
	const loaded = await Promise.race([hydration, new Promise<never>((_resolve, reject) => {
		if (signal.aborted) return reject(signal.reason);
		signal.addEventListener("abort", () => reject(signal.reason), { once: true });
	})]);
	for (const entry of loaded) if (entry.status === "fulfilled") {
		const { artifact, kind, payload } = entry.value;
		const linked = payload.objects.some((obj) => matchesGraphQuery(groups, [titleOf(obj, types.status === "fulfilled" ? types.value.find((type) => type.apiName === obj.__apiName) : undefined)]));
		if (!linked && !matchesGraphQuery(groups, [artifact.name, names[kind]])) continue;
		hits.push({ kind: "artifact", id: `artifact:${artifact.rid}`, label: artifact.name, typeLabel: names[kind], artifact, payload });
	}
	signal.throwIfAborted();
	if (objectError && !hits.length) throw objectError;
	if (hits.length) onProgress?.([...hits]);
	const byType = types.status === "fulfilled" ? types.value : [];
	const linkSources = await api.objects("", signal).catch(() => objects);
	const candidates = linkSources;
	const sourceTypes = [...new Map([...byType, ...candidates.map(({ type }) => type)].map((type) => [type.apiName, type])).values()];
	const linkTypesBySource = await Promise.allSettled(sourceTypes.map(async (type) => ({ type, links: await api.links(type.apiName) })));
	for (const entry of linkTypesBySource) {
		if (entry.status !== "fulfilled") continue;
		for (const link of entry.value.links) {
			if (!matchesGraphQuery(groups, [link.displayName, link.apiName])) continue;
			hits.push({ kind: "link type", id: `link-type:${entry.value.type.apiName}:${link.apiName}`, label: link.displayName, typeLabel: `${entry.value.type.displayName} → ${byType.find((type) => type.apiName === link.objectTypeApiName)?.displayName ?? link.objectTypeApiName} · Link type`, payload: { objects: [], links: [] } });
		}
	}
	if (hits.length) onProgress?.([...hits]);
	const outgoing = new Map(linkTypesBySource.flatMap((entry) => entry.status === "fulfilled" ? [[entry.value.type.apiName, entry.value.links] as const] : []));
	const lookups = candidates.flatMap(({ obj, type }) => (outgoing.get(type.apiName) ?? []).map((link) => ({ obj, type, link })));
	for (let offset = 0; offset < lookups.length; offset += 6) {
		signal.throwIfAborted();
		const relations = await Promise.allSettled(lookups.slice(offset, offset + 6).map(async ({ obj, type, link }) => {
			const targets = await api.linked(type.apiName, obj.__primaryKey, link.apiName, signal);
			return targets.flatMap((target) => {
				const targetType = byType.find((item) => item.apiName === target.__apiName);
				const [from, to] = [idOf(obj), idOf(target)].sort();
				const id = `${from}|${to}|${link.apiName}`;
				const label = `${titleOf(obj, type)} — ${link.displayName} — ${titleOf(target, targetType)}`;
				const typeLabel = `${type.displayName} → ${targetType?.displayName ?? link.objectTypeApiName} · Link`;
				return matchesGraphQuery(groups, [label, typeLabel, link.apiName]) ? [{ kind: "link" as const, id, label, typeLabel, payload: { objects: [obj, target], links: [{ id, from: idOf(obj), to: idOf(target), label: link.displayName }] } }] : [];
			});
		}));
		for (const entry of relations) if (entry.status === "fulfilled") hits.push(...entry.value);
	}
	signal.throwIfAborted();
	return [...new Map(hits.map((hit) => [hit.id, hit])).values()];
};
export const finderPayload = (results: FinderResult[]): GraphImportPayload => ({ objects: [...new Map(results.flatMap((hit) => hit.kind === "object" ? [hit.obj] : hit.payload.objects).map((obj) => [idOf(obj), obj])).values()], links: [...new Map(results.flatMap((hit) => hit.kind === "object" ? [] : hit.payload.links).map((link) => [link.id, link])).values()] });
