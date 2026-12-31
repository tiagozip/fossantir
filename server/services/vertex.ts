import { onDemoPurge } from "../lib/demo-data";
import { Database } from "bun:sqlite";
import { join } from "node:path";
import { kvGet, kvSet, migrate, pg } from "../db";
import { assertAccess, authorize, claim, claimOf, READ, WRITE } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, me, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";

type Graph = {
	metadata: {
		graphRid: string;
		publishedStatus:
			| {
					type: "draft";
					draft: { publishedToGraphPointerRids: string[] };
			  }
			| {
					type: "published";
					published: {
						version: number;
						message: string;
						publishedBy: string;
						graphPointerRid: string;
					};
			  };
		branchedFrom?: string;
		branchedFromGraphPointer?: string;
	};
	graphState: Record<string, unknown>;
	subGraphs: Record<string, unknown>;
	generationMethod?: unknown;
};

const withSubGraphDefaults = (subGraph: unknown) => {
	const value = (subGraph ?? {}) as Record<string, unknown>;
	const backings = (value.componentRootBackings ?? {}) as Record<
		string,
		unknown
	>;
	return {
		subGraphType: "GRAPH",
		displayName: "New graph",
		description: "",
		compassTags: [],
		components: {},
		componentRoots: {},
		...value,
		componentRootBackings: {
			...backings,
			nodes: backings.nodes ?? {},
			edges: backings.edges ?? {},
		},
	};
};

const database = new Database(
	process.env.FOSSANTIR_VERTEX_DB ??
		join(import.meta.dir, "../data/vertex.sqlite"),
	{ create: true },
);
database.run("PRAGMA busy_timeout = 5000");
database.run(
	"CREATE TABLE IF NOT EXISTS graphs (rid TEXT PRIMARY KEY, graph TEXT NOT NULL, resource TEXT NOT NULL)",
);
const graphs = new Map<string, Graph>();
for (const row of database
	.query("SELECT graph, resource FROM graphs")
	.all() as { graph: string; resource: string }[]) {
	const graph = JSON.parse(row.graph) as Graph;
	graph.subGraphs = Object.fromEntries(
		Object.entries(graph.subGraphs).map(([id, entry]) => [
			id,
			{ subGraph: withSubGraphDefaults((entry as { subGraph: unknown }).subGraph) },
		]),
	);
	const resource = JSON.parse(row.resource);
	graphs.set(graph.metadata.graphRid, graph);
	if (!byRid(resource.rid)) resources.push(resource);
}
database.run(
	"CREATE TABLE IF NOT EXISTS states (id TEXT PRIMARY KEY, state TEXT NOT NULL)",
);
const states = new Map<string, unknown>();
for (const row of database.query("SELECT id, state FROM states").all() as {
	id: string;
	state: string;
}[])
	states.set(row.id, JSON.parse(row.state));
database.run(
	"CREATE TABLE IF NOT EXISTS graph_pointers (rid TEXT PRIMARY KEY, pointer TEXT NOT NULL)",
);
type GraphPointer = {
	graphPointerRid: string;
	graphRid: string;
	subject: { objectRid: string };
	name: string;
	projectRid: string;
	createdBy: string;
	createdOn: string;
	history: { graphRid: string; message: string; publishedBy: string }[];
};
const pointers = new Map<string, GraphPointer>();
for (const row of database
	.query("SELECT pointer FROM graph_pointers")
	.all() as { pointer: string }[]) {
	const pointer = JSON.parse(row.pointer) as GraphPointer;
	pointers.set(pointer.graphPointerRid, pointer);
}
const prefix = "/opus-server/api/graph/v2";

const notFoundError = (name: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `GraphServiceV2:${name}` },
		{ status: 404 },
	);

const persistPointer = (pointer: GraphPointer) =>
	database
		.query(
			"INSERT OR REPLACE INTO graph_pointers (rid, pointer) VALUES (?, ?)",
		)
		.run(pointer.graphPointerRid, JSON.stringify(pointer));

const persistGraph = (graphRid: string) => {
	const resource = byRid(graphRid);
	const graph = graphs.get(graphRid);
	if (!resource || !graph) return;
	database
		.query("INSERT OR REPLACE INTO graphs (rid, graph, resource) VALUES (?, ?, ?)")
		.run(graphRid, JSON.stringify(graph), JSON.stringify(resource));
};

type GraphVersions = {
	config?: unknown;
	versions: { versionNumber: number; createdOn: string; createdBy: string; changelog?: string; graph: Graph }[];
	autosaves: { mostRecentManualSave: number; autosavesSinceLastManualSave: number; createdOn: string; createdBy: string; graph: Graph }[];
};
const versionsFor = (rid: string) => kvGet<GraphVersions>("vertex-graph-versions", rid);
const saveVersions = async (rid: string, versions: GraphVersions) => {
	await migrate();
	await kvSet("vertex-graph-versions", rid, versions);
};
const trimAutosaves = (versions: GraphVersions) => {
	const maximumCount = Number((versions.config as { maximumCount?: number })?.maximumCount);
	if (Number.isInteger(maximumCount) && maximumCount > 0)
		versions.autosaves = versions.autosaves.slice(-maximumCount);
};
const history = (versions: GraphVersions) => ({
	versionHistory: versions.versions.map(({ graph, ...entry }) => entry),
	autosaveHistory: versions.autosaves.map(({ graph, ...entry }) => entry),
	autosaveConfig: versions.config,
});
const recordVersion = (
	versions: GraphVersions,
	graph: Graph,
	input: { isAutosave?: boolean; changelog?: string } | undefined,
) => {
	const createdOn = new Date().toISOString();
	if (input?.isAutosave) {
		const version = versions.versions.at(-1)?.versionNumber ?? 1;
		const index = Math.max(0, ...versions.autosaves.filter((v) => v.mostRecentManualSave === version).map((v) => v.autosavesSinceLastManualSave)) + 1;
		versions.autosaves.push({ mostRecentManualSave: version, autosavesSinceLastManualSave: index, createdOn, createdBy: me.id, graph: structuredClone(graph) });
		trimAutosaves(versions);
	} else {
		versions.versions.push({ versionNumber: (versions.versions.at(-1)?.versionNumber ?? 0) + 1, createdOn, createdBy: me.id, changelog: input?.changelog, graph: structuredClone(graph) });
	}
};

type GraphTemplate = {
	rid: string;
	name: string;
	parentFolderRid: string;
	parameters: Record<string, unknown>;
	subGraphs: Record<string, { consumableObjectTypes?: { objectType: string }[]; [key: string]: unknown }>;
	objectTypes?: string[];
	[key: string]: unknown;
};
const templateFor = (rid: string) => kvGet<GraphTemplate>("vertex-graph-template", rid);
const saveTemplate = async (template: GraphTemplate) => {
	await migrate();
	await kvSet("vertex-graph-template", template.rid, template);
};
const templateMetadata = (template: GraphTemplate) => ({
	rid: template.rid,
	name: template.name,
	objectTypes:
		template.objectTypes ??
		Object.values(template.subGraphs ?? {}).flatMap((sub) =>
			(sub.consumableObjectTypes ?? []).map((entry) => entry.objectType),
		),
});

const pointerView = (pointer: GraphPointer) => {
	const { history: _history, ...view } = pointer;
	return view;
};

const objectTypeRidOf = (objectRid: string) => {
	const match = objectRid.match(/^ri\.phonograph2-objects\.main\.object\.([^.]+)\./);
	return match ? `ri.ontology.main.object-type.${match[1]}` : undefined;
};

const publishTo = (
	pointer: GraphPointer,
	graphRid: string,
	message: string,
) => {
	pointer.history.unshift({ graphRid, message, publishedBy: me.id });
	pointer.graphRid = graphRid;
	const graph = graphs.get(graphRid);
	if (graph) {
		graph.metadata.publishedStatus = {
			type: "published",
			published: {
				version: pointer.history.length,
				message,
				publishedBy: me.id,
				graphPointerRid: pointer.graphPointerRid,
			},
		};
		persistGraph(graphRid);
	}
	persistPointer(pointer);
};

type SubGraphMerge = "KEEP_PUBLISHED" | "TAKE_UPDATED";
const mergePublished = (graph: Graph, published: Graph, choices: Record<string, SubGraphMerge>) => {
	const base = graphs.get(graph.metadata.branchedFrom ?? "")?.subGraphs ?? {};
	const subGraphs: Record<string, unknown> = {};
	const subGraphsRequiringMerge: string[] = [];
	for (const id of new Set([...Object.keys(graph.subGraphs), ...Object.keys(published.subGraphs)])) {
		const mine = graph.subGraphs[id];
		const theirs = published.subGraphs[id];
		const conflicting =
			!Bun.deepEquals(mine, theirs) && !Bun.deepEquals(theirs, base[id]) && !Bun.deepEquals(mine, base[id]);
		if (conflicting && !["KEEP_PUBLISHED", "TAKE_UPDATED"].includes(choices[id])) {
			subGraphsRequiringMerge.push(id);
			continue;
		}
		const keepPublished = conflicting ? choices[id] === "KEEP_PUBLISHED" : Bun.deepEquals(mine, base[id]);
		const chosen = keepPublished ? theirs : mine;
		if (chosen !== undefined) subGraphs[id] = structuredClone(chosen);
	}
	return { subGraphs, subGraphsRequiringMerge };
};

const historyView = (pointer: GraphPointer) =>
	pointer.history.flatMap((entry) => {
		const graph = graphs.get(entry.graphRid);
		const resource = byRid(entry.graphRid);
		if (!graph) return [];
		return [
			{
				...graph.metadata,
				createdBy: resource?.createdBy ?? entry.publishedBy,
				createdOn: resource?.createdAt ?? pointer.createdOn,
				name: resource?.name ?? pointer.name,
				url: `/workspace/vertex/graph/${entry.graphRid}`,
				changelog: entry.message,
			},
		];
	});

const readablePointers = async (matches: (pointer: GraphPointer) => boolean) => {
	const readable: GraphPointer[] = [];
	for (const pointer of pointers.values())
		if (matches(pointer) && (await authorize(pointer.projectRid, READ)).allowed) readable.push(pointer);
	return readable;
};

const handlePointers = async (
	rest: string,
	method: string,
	body: () => Promise<any>,
) => {
	if (rest === "/pointers" && method === "POST") {
		const input = await body();
		const rids: string[] = Array.isArray(input)
			? input
			: (input?.graphPointerRids ?? []);
		const readable = await readablePointers((pointer) => rids.includes(pointer.graphPointerRid));
		return json({
			graphPointers: Object.fromEntries(
				readable.map((pointer) => [pointer.graphPointerRid, pointerView(pointer)]),
			),
		});
	}
	if (rest === "/pointer" && method === "POST") {
		const input = await body();
		const objectRid = input?.subject?.objectRid;
		const name = String(input?.name ?? "").trim();
		if (
			typeof objectRid !== "string" ||
			typeof input?.graphRid !== "string" ||
			typeof input?.projectRid !== "string" ||
			!name
		)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "GraphServiceV2:InvalidGraphPointer",
				},
				{ status: 400 },
			);
		if (!graphs.has(input.graphRid)) return notFoundError("GraphNotFound");
		if (!byRid(input.projectRid)) return notFoundError("ProjectNotFound");
		if (
			[...pointers.values()].some(
				(pointer) =>
					pointer.projectRid === input.projectRid &&
					pointer.subject.objectRid === objectRid,
			)
		)
			return json(
				{
					errorCode: "CONFLICT",
					errorName: "GraphServiceV2:GraphPointerAlreadyExists",
				},
				{ status: 409 },
			);
		const pointer: GraphPointer = {
			graphPointerRid: `ri.opus.main.graph-pointer.${crypto.randomUUID()}`,
			graphRid: input.graphRid,
			subject: { objectRid },
			name,
			projectRid: input.projectRid,
			createdBy: me.id,
			createdOn: new Date().toISOString(),
			history: [],
		};
		pointers.set(pointer.graphPointerRid, pointer);
		publishTo(
			pointer,
			input.graphRid,
			String(input.publishMessage ?? "Initial publish."),
		);
		return json({ graphPointer: pointerView(pointer) });
	}
	const object = rest.match(/^\/pointer\/object\/([^/]+)$/);
	if (object && method === "GET") {
		const objectRid = decodeURIComponent(object[1]);
		return json({
			graphPointers: (await readablePointers((pointer) => pointer.subject.objectRid === objectRid)).map(pointerView),
			nextPageToken: null,
		});
	}
	const objectType = rest.match(/^\/pointer\/object-type\/([^/]+)$/);
	if (objectType && method === "GET") {
		const objectTypeRid = decodeURIComponent(objectType[1]);
		return json({
			graphPointers: (
				await readablePointers((pointer) => objectTypeRidOf(pointer.subject.objectRid) === objectTypeRid)
			).map(pointerView),
			nextPageToken: null,
		});
	}
	const subject = rest.match(/^\/pointer\/([^/]+)\/subject\/([^/]+)$/);
	if (subject && method === "GET") {
		const projectRid = decodeURIComponent(subject[1]);
		const objectRid = decodeURIComponent(subject[2]);
		const found = [...pointers.values()].find(
			(pointer) =>
				pointer.projectRid === projectRid &&
				pointer.subject.objectRid === objectRid,
		);
		return json(found ? pointerView(found) : null);
	}
	const single = rest.match(/^\/pointer\/([^/]+)(?:\/(graph|history))?$/);
	if (!single) return undefined;
	const pointer = pointers.get(decodeURIComponent(single[1]));
	if (!pointer) return method === "GET" && single[2] !== "history" ? json(null) : notFoundError("GraphPointerNotFound");
	await assertAccess(pointer.projectRid, READ);
	if (method === "GET" && !single[2]) return json(pointerView(pointer));
	if (method === "GET" && single[2] === "graph") {
		await assertAccess(pointer.graphRid, READ);
		const graph = graphs.get(pointer.graphRid);
		return json(graph ? { pointer: pointerView(pointer), graph } : null);
	}
	if (method === "GET" && single[2] === "history")
		return json({ graphs: historyView(pointer), nextPageToken: null });
	if (method === "PUT" && !single[2]) {
		await assertAccess(pointer.projectRid, WRITE);
		const input = await body();
		const name = String(input?.name ?? "").trim();
		if (!name)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "GraphServiceV2:InvalidGraphPointer",
				},
				{ status: 400 },
			);
		pointer.name = name;
		persistPointer(pointer);
		return json({ graphPointer: pointerView(pointer) });
	}
	return undefined;
};

export const renameVertexGraph = (rid: string, name: string) => {
	const resource = byRid(rid);
	if (!graphs.has(rid) || !resource || !name.trim() || name.includes("/"))
		return undefined;
	if (
		resources.some(
			(other) =>
				other.rid !== rid &&
				other.parent === resource.parent &&
				other.name === name.trim(),
		)
	)
		return undefined;
	resource.name = name.trim();
	resource.updatedAt = new Date().toISOString();
	database
		.query("UPDATE graphs SET resource = ? WHERE rid = ?")
		.run(JSON.stringify(resource), rid);
	return resource;
};

export default {
	name: "vertex",
	prefix,
	async handle({ path, method, body }) {
		const rest = path.slice(prefix.length);
		if (rest === "/template" && method === "POST") {
			const input = await body();
			const parent = byRid(input?.parentFolderRid);
			if (!parent || !["compass-project", "compass-folder"].includes(parent.type)) return notFoundError("ParentFolderNotFound");
			if (!input?.name || !input?.subGraphs || !input?.parameters) return json({ errorCode: "INVALID_ARGUMENT", errorName: "GraphServiceV2:InvalidGraphTemplate" }, { status: 400 });
			const rid = `ri.opus.main.graph-template.${crypto.randomUUID()}`;
			const timestamp = new Date().toISOString();
			await saveTemplate({ ...input, rid });
			resources.push({ rid, name: input.name, type: "vertex-graph-template", parent: parent.rid, createdBy: me.id, createdAt: timestamp, updatedAt: timestamp });
			scheduleFlush();
			return json({ graphTemplateRid: rid });
		}
		if (rest === "/templates" && method === "POST") {
			const input = await body();
			const rids = Array.isArray(input) ? input : (input?.graphTemplateRids ?? []);
			const entries = await Promise.all(rids.map(async (rid: string) => [rid, await templateFor(rid)] as const));
			return json({ graphTemplates: Object.fromEntries(entries.filter(([, value]) => value)) });
		}
		const templateMatch = rest.match(/^\/template\/(?:metadata\/)?([^/]+)(\/duplicate)?$/);
		if (templateMatch) {
			const rid = decodeURIComponent(templateMatch[1]);
			const template = await templateFor(rid);
			if (!template) return method === "GET" ? json(null) : notFoundError("GraphTemplateNotFound");
			if (method === "GET" && !templateMatch[2]) return json(rest.startsWith("/template/metadata/") ? templateMetadata(template) : template);
			if (method === "PUT" && !templateMatch[2]) {
				const input = await body();
				if (!input || typeof input !== "object" || Array.isArray(input)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "GraphServiceV2:InvalidGraphTemplate" }, { status: 400 });
				await saveTemplate({ ...template, ...input, rid, name: template.name, parentFolderRid: template.parentFolderRid });
				return json({});
			}
			if (method === "POST" && templateMatch[2]) {
				const input = await body();
				const parent = byRid(input?.parentFolderRid ?? template.parentFolderRid);
				if (!parent || !["compass-project", "compass-folder"].includes(parent.type)) return notFoundError("ParentFolderNotFound");
				await assertAccess(parent.rid, WRITE);
				const newRid = `ri.opus.main.graph-template.${crypto.randomUUID()}`;
				const name = String(input?.name ?? `${template.name} (copy)`);
				const timestamp = new Date().toISOString();
				await saveTemplate({ ...template, ...input, rid: newRid, name, parentFolderRid: parent.rid });
				resources.push({ rid: newRid, name, type: "vertex-graph-template", parent: parent.rid, createdBy: me.id, createdAt: timestamp, updatedAt: timestamp });
				scheduleFlush();
				return json({ graphTemplateRid: newRid });
			}
			return undefined;
		}
		const legacy = rest.match(/^\/legacy-graph\/([^/]+)$/);
		if (legacy && method === "GET") {
			const graph = graphs.get(decodeURIComponent(legacy[1]));
			return graph ? json({ graph }) : notFoundError("GraphNotFound");
		}
		const versionRoute = rest.match(/^\/graph\/([^/]+)\/([^/]+(?:\/autosave\/[^/]+|\/[^/]+\/revert|\/revert)?)$/);
		if (
			versionRoute &&
			versionRoute[1] !== "published" &&
			!["metadata", "duplicate", "publish", "revert"].includes(versionRoute[2])
		) {
			const rid = decodeURIComponent(versionRoute[1]);
			const graph = graphs.get(rid);
			if (!graph) return notFoundError("GraphNotFound");
			const action = versionRoute[2];
			const existingVersions = await versionsFor(rid);
			if (action === "enableVersioning" && method === "POST") {
				const input = await body();
				const versions = existingVersions ?? { versions: [], autosaves: [] };
				if (!existingVersions) recordVersion(versions, graph, { changelog: input?.changelog });
				versions.config = input?.autosaveConfig ?? versions.config;
				trimAutosaves(versions);
				await saveVersions(rid, versions);
				return json(history(versions));
			}
			if (action === "autosaveConfig" && method === "PUT") {
				if (!existingVersions) return notFoundError("VersionHistoryNotFound");
				existingVersions.config = await body();
				trimAutosaves(existingVersions);
				await saveVersions(rid, existingVersions);
				return json({});
			}
			if (!existingVersions) return notFoundError("VersionHistoryNotFound");
			const parts = action.split("/");
			const number = Number(parts[0]);
			const index = parts[1] === "autosave" ? Number(parts[2]) : parts[2] === "revert" ? Number(parts[1]) : undefined;
			if (!Number.isSafeInteger(number) || number < 1 || (index !== undefined && (!Number.isSafeInteger(index) || index < 1)))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "GraphServiceV2:InvalidGraphVersion" }, { status: 400 });
			const snapshot = index === undefined ? existingVersions.versions.find((entry) => entry.versionNumber === number) : existingVersions.autosaves.find((entry) => entry.mostRecentManualSave === number && entry.autosavesSinceLastManualSave === index);
			if (!snapshot) return notFoundError("GraphVersionNotFound");
			if (method === "GET" && !action.endsWith("/revert")) return json({ graph: { ...snapshot.graph, metadata: graph.metadata, ...history(existingVersions) } });
			if (method === "PUT" && action.endsWith("/revert")) {
				const restored = { ...structuredClone(snapshot.graph), metadata: graph.metadata };
				recordVersion(existingVersions, restored, {});
				await saveVersions(rid, existingVersions);
				graphs.set(rid, restored);
				persistGraph(rid);
				return json({ graph: { ...restored, ...history(existingVersions) } });
			}
			return undefined;
		}
		const mutate = rest.match(/^\/graph\/published\/([^/]+)$/);
		if (mutate && method === "POST") {
			const rid = decodeURIComponent(mutate[1]);
			const graph = graphs.get(rid);
			if (!graph) return notFoundError("GraphNotFound");
			if (graph.metadata.publishedStatus.type !== "published") return json({ errorCode: "INVALID_ARGUMENT", errorName: "GraphServiceV2:GraphNotPublished" }, { status: 400 });
			const input = await body();
			if (!input || typeof input !== "object" || (!input.graphState && !input.subGraphs)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "GraphServiceV2:InvalidGraph" }, { status: 400 });
			if (input.graphState) graph.graphState = structuredClone(input.graphState);
			if (input.subGraphs) graph.subGraphs = Object.fromEntries(Object.entries(input.subGraphs).map(([id, sub]) => [id, { subGraph: withSubGraphDefaults(sub) }]));
			persistGraph(rid);
			return json({ graph });
		}
		if (rest.startsWith("/state/")) {
			const id = decodeURIComponent(rest.slice(7));
			const graphRid = (states.get(id) as { graphRid?: unknown } | undefined)?.graphRid;
			if (typeof graphRid === "string") await assertAccess(graphRid, method === "GET" ? READ : WRITE);
			if (method === "GET")
				return states.has(id)
					? json(states.get(id))
					: json(
							{
								errorCode: "NOT_FOUND",
								errorName: "GraphServiceV2:UiStateNotFound",
							},
							{ status: 404 },
						);
			if (method === "PUT") {
				const state = await body();
				states.set(id, state);
				database
					.query("INSERT OR REPLACE INTO states (id, state) VALUES (?, ?)")
					.run(id, JSON.stringify(state));
				return new Response(null, { status: 204 });
			}
			return undefined;
		}
		if (rest === "/pointers" || rest.startsWith("/pointer"))
			return handlePointers(rest, method, body);
		const publish = rest.match(/^\/graph\/([^/]+)\/(publish|revert)$/);
		if (publish && (method === (publish[2] === "revert" ? "PUT" : "POST"))) {
			const graphRid = decodeURIComponent(publish[1]);
			const graph = graphs.get(graphRid);
			if (!graph) return notFoundError("GraphNotFound");
			const input = await body();
			const pointer = pointers.get(String(input?.graphPointerRid));
			if (!pointer) return notFoundError("GraphPointerNotFound");
			await assertAccess(pointer.projectRid, WRITE);
			if (publish[2] === "revert") {
				publishTo(pointer, graphRid, String(input?.revertMessage ?? "Revert"));
				return json({ graphPointer: pointerView(pointer) });
			}
			const published = graphs.get(pointer.graphRid);
			if (
				published &&
				pointer.graphRid !== graphRid &&
				graph.metadata.branchedFromGraphPointer === pointer.graphPointerRid &&
				graph.metadata.branchedFrom !== pointer.graphRid
			) {
				await assertAccess(pointer.graphRid, READ);
				const { subGraphs, subGraphsRequiringMerge } = mergePublished(graph, published, input?.subGraphMerges ?? {});
				if (subGraphsRequiringMerge.length)
					return json({ type: "mergeRequired", mergeRequired: { subGraphsRequiringMerge } });
				graph.subGraphs = subGraphs;
				graph.metadata.branchedFrom = pointer.graphRid;
			}
			if (pointer.graphRid !== graphRid)
				publishTo(pointer, graphRid, String(input?.publishMessage ?? ""));
			return json({
				type: "success",
				success: { graphPointer: pointerView(pointer) },
			});
		}
		if (
			(rest === "/graphs" || rest === "/graphs/metadata") &&
			method === "POST"
		) {
			const input = await body();
			const rids = Array.isArray(input) ? input : (input.graphRids ?? []);
			const values = Object.fromEntries(
				rids
					.filter((rid: string) => graphs.has(rid))
					.map((rid: string) => [
						rid,
						rest.endsWith("metadata")
							? graphs.get(rid)?.metadata
							: graphs.get(rid),
					]),
			);
			return json(
				rest.endsWith("metadata")
					? { graphMetadata: values }
					: { graphs: values },
			);
		}
		const match = rest.match(
			/^\/graph(?:\/([^/]+)(?:\/(metadata|duplicate))?)?$/,
		);
		if (!match) return undefined;
		const rid = match[1] ? decodeURIComponent(match[1]) : undefined;
		const sourcePointer = rid && match[2] === "duplicate" ? pointers.get(rid) : undefined;
		if (sourcePointer) {
			await assertAccess(sourcePointer.projectRid, READ);
			await assertAccess(sourcePointer.graphRid, READ);
		}
		const existing = rid ? graphs.get(sourcePointer?.graphRid ?? rid) : undefined;
		if (rid && !existing)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "GraphServiceV2:GraphNotFound" },
				{ status: 404 },
			);
		if (existing && method === "GET") {
			const versions = match[2] === "metadata" ? undefined : await versionsFor(rid as string);
			return json(
				match[2] === "metadata"
					? { metadata: existing.metadata, graphMetadata: existing.metadata }
					: { graph: { ...existing, ...(versions ? history(versions) : {}) } },
			);
		}
		if (method !== "POST" && method !== "PUT") return undefined;
		const input = await body();
		const duplicating = match[2] === "duplicate" && method === "POST";
		const creating = (!rid && method === "POST") || duplicating;
		if (!creating && (!existing || method !== "PUT" || match[2]))
			return undefined;
		const subGraphs =
			input.subGraphs ??
			(duplicating && existing
				? Object.fromEntries(
						Object.entries(existing.subGraphs).map(([id, value]) => [
							id,
							(value as { subGraph: unknown }).subGraph,
						]),
					)
				: undefined);
		const graphState =
			input.graphState ?? (duplicating ? existing?.graphState : undefined);
		if (
			!subGraphs ||
			typeof subGraphs !== "object" ||
			Array.isArray(subGraphs) ||
			!graphState ||
			typeof graphState !== "object" ||
			Array.isArray(graphState)
		)
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "GraphServiceV2:InvalidGraph",
				},
				{ status: 400 },
			);
		const parent = creating ? byRid(input.parentFolderRid) : undefined;
		if (
			creating &&
			(!parent || !["compass-project", "compass-folder"].includes(parent.type))
		)
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "GraphServiceV2:ParentFolderNotFound",
				},
				{ status: 404 },
			);
		if (parent) await assertAccess(parent.rid, WRITE);
		const name = String(input.name ?? "").trim();
		if (creating && (!name || name.includes("/")))
			return json(
				{
					errorCode: "INVALID_ARGUMENT",
					errorName: "GraphServiceV2:InvalidName",
				},
				{ status: 400 },
			);
		if (
			creating &&
			resources.some(
				(resource) => resource.parent === parent?.rid && resource.name === name,
			)
		)
			return json(
				{
					errorCode: "CONFLICT",
					errorName: "GraphServiceV2:NameAlreadyExists",
				},
				{ status: 409 },
			);
		const graphRid = creating
			? `ri.opus.main.graph.${crypto.randomUUID()}`
			: (rid as string);
		const timestamp = new Date().toISOString();
		graphs.set(graphRid, {
			metadata:
				existing && !creating
					? {
							...existing.metadata,
							branchedFrom: input.branchedFrom ?? undefined,
							branchedFromGraphPointer: input.branchedFrom ? existing.metadata.branchedFromGraphPointer : undefined,
						}
					: {
							graphRid,
							publishedStatus: {
								type: "draft",
								draft: { publishedToGraphPointerRids: [] },
							},
							branchedFrom: input.branchedFrom,
							branchedFromGraphPointer: input.branchedFromGraphPointer,
						},
			graphState: structuredClone(graphState),
			subGraphs: Object.fromEntries(
				Object.entries(structuredClone(subGraphs)).map(([id, subGraph]) => [
					id,
					{ subGraph: withSubGraphDefaults(subGraph) },
				]),
			),
			generationMethod: input.generationMethod ?? (creating ? undefined : existing?.generationMethod),
		});
		if (creating)
			resources.push({
				rid: graphRid,
				name,
				type: "vertex-graph",
				parent: parent?.rid ?? null,
				createdBy: me.id,
				createdAt: timestamp,
				updatedAt: timestamp,
			});
		const resource = byRid(graphRid);
		if (resource) {
			resource.updatedAt = timestamp;
			database
				.query(
					"INSERT OR REPLACE INTO graphs (rid, graph, resource) VALUES (?, ?, ?)",
				)
				.run(
					graphRid,
					JSON.stringify(graphs.get(graphRid)),
					JSON.stringify(resource),
				);
		}
		if (!creating) {
			const versions = await versionsFor(graphRid);
			if (versions) {
				recordVersion(versions, graphs.get(graphRid) as Graph, input);
				await saveVersions(graphRid, versions);
				return json(history(versions));
			}
		}
		return json(creating ? { graphRid } : {});
	},
} satisfies Service;

database.run(
	"CREATE TABLE IF NOT EXISTS model_graphs (rid TEXT PRIMARY KEY, definition TEXT NOT NULL)",
);
database.run(
	"CREATE TABLE IF NOT EXISTS scenarios (rid TEXT PRIMARY KEY, scenario TEXT NOT NULL)",
);
database.run(
	"CREATE TABLE IF NOT EXISTS scenario_runs (rid TEXT PRIMARY KEY, run TEXT NOT NULL)",
);
database.run(
	"CREATE TABLE IF NOT EXISTS forks (rid TEXT PRIMARY KEY, fork TEXT NOT NULL)",
);

const readRow = (table: string, column: string, rid: string) => {
	const row = database
		.query(`SELECT ${column} AS value FROM ${table} WHERE rid = ?`)
		.get(rid) as { value: string } | null;
	return row ? JSON.parse(row.value) : undefined;
};

const writeRow = (table: string, column: string, rid: string, value: unknown) => {
	database
		.query(`INSERT OR REPLACE INTO ${table} (rid, ${column}) VALUES (?, ?)`)
		.run(rid, JSON.stringify(value));
};

const scenarioNotFound = (name: string) =>
	json(
		{ errorCode: "NOT_FOUND", errorName: `ScenariosV2Service:${name}` },
		{ status: 404 },
	);

const createdByOther = (stored: { createdBy?: string } | undefined) =>
	stored?.createdBy !== undefined && stored.createdBy !== currentUser().id && !currentUser().isAdmin;
const scenarioInvalid = () =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName: "ScenariosV2Service:InvalidRequest",
		},
		{ status: 400 },
	);

const isRecord = (value: unknown): value is Record<string, unknown> =>
	!!value && typeof value === "object" && !Array.isArray(value);


const createForkRid = () => `ri.opus.main.fork.${crypto.randomUUID()}`;
const forkView = (forkRid: string, fork: Record<string, unknown>) => ({
	fork: {
		...fork,
		forkRid,
		objectProperties: fork.objectProperties ?? {},
		editedSeries: fork.editedSeries ?? {},
		editedObjects: fork.editedObjects ?? Object.keys((fork.objectProperties ?? {}) as Record<string, unknown>),
		createdObjects: fork.createdObjects ?? [],
	},
});

const executeRun = (run: Record<string, unknown>) => {
	if (isRecord(run.execution))
		return run.execution as { result: unknown; nodes: Record<string, unknown> };
	const scenario = readRow("scenarios", "scenario", String(run.scenarioRid)) ?? {};
	const overrides = isRecord(scenario.forkOverrides) ? scenario.forkOverrides : {};
	const base = {
		objectProperties: isRecord(overrides.objectProperties)
			? overrides.objectProperties
			: {},
		editedSeries: isRecord(overrides.seriesOverrides)
			? overrides.seriesOverrides
			: {},
	};
	const locator = scenario.modelGraphLocator;
	const graph =
		locator?.type === "modelGraphRid"
			? readRow("model_graphs", "definition", locator.modelGraphRid)
			: undefined;
	const graphNodes: Record<string, Record<string, unknown>> = isRecord(graph?.nodes)
		? graph.nodes
		: {};
	const edges: { origin: string; destination: string }[] = Array.isArray(graph?.edges)
		? graph.edges.filter(
				(edge: unknown) =>
					isRecord(edge) && edge.origin in graphNodes && edge.destination in graphNodes,
			)
		: [];
	const indegree = new Map(Object.keys(graphNodes).map((id) => [id, 0]));
	for (const edge of edges)
		indegree.set(edge.destination, (indegree.get(edge.destination) ?? 0) + 1);
	const order: string[] = [];
	while (indegree.size > 0) {
		const ready = [...indegree].filter(([, count]) => count === 0).map(([id]) => id).sort();
		if (ready.length === 0) break;
		for (const id of ready) {
			order.push(id);
			indegree.delete(id);
			for (const edge of edges)
				if (edge.origin === id)
					indegree.set(edge.destination, (indegree.get(edge.destination) ?? 0) - 1);
		}
	}
	const startedAt = new Date().toISOString();
	const nodes: Record<string, unknown> = {};
	const modelInputForks: Record<string, string> = {};
	const modelOutputForks: Record<string, string> = {};
	const saveFork = () => {
		const forkRid = createForkRid();
		writeRow("forks", "fork", forkRid, base);
		return forkRid;
	};
	const execution =
		indegree.size > 0
			? {
					result: {
						type: "failure",
						failure: {
							type: "runtime",
							runtime: { error: { message: "Cycle in model graph" } },
						},
					},
					nodes,
				}
			: (() => {
					for (const id of order) {
						if (graphNodes[id]?.type !== "configRid") continue;
						modelInputForks[id] = saveFork();
						modelOutputForks[id] = saveFork();
						nodes[id] = {
							startedAt,
							finishedAt: new Date().toISOString(),
							readInputValues: [],
						};
					}
					return {
						result: {
							type: "success",
							success: {
								modelInputForks,
								modelOutputForks,
								outputForkRid: saveFork(),
								roleForks: {},
							},
						},
						nodes,
					};
				})();
	writeRow("scenario_runs", "run", String(run.scenarioRunRid), { ...run, execution });
	return execution;
};

type VersionedScenario = {
	versionedScenarioRid: string;
	latest: string;
	temporary: boolean;
	name?: string;
	parentRid?: string;
	createdBy?: string;
};

const mayUseScenario = async (rid: string, operation: typeof READ | typeof WRITE) => {
	const scenario: VersionedScenario | undefined = readRow("scenarios", "scenario", rid);
	if (scenario?.parentRid) {
		await assertAccess(scenario.parentRid, operation);
		return true;
	}
	const { id, isAdmin } = currentUser();
	const createdBy = scenario?.createdBy ?? claimOf(rid)?.createdBy;
	return isAdmin || !createdBy || createdBy === id;
};

const writeScenarioVersion = (input: Record<string, unknown>, versionedScenarioRid: string) => {
	const scenarioRid = `ri.opus.main.scenario.${crypto.randomUUID()}`;
	writeRow("scenarios", "scenario", scenarioRid, {
		modelGraphLocator: { type: "none", none: {} },
		forkOverrides: {},
		actions: [],
		...input,
		versionedScenarioRid,
		scenarioRid,
	});
	return scenarioRid;
};

const scenarioVersionBase = "/opus-server/api/scenario/v2/versioned";

export const scenarioVersion = {
	name: "vertex-scenario-version",
	prefix: scenarioVersionBase,
	async handle({ path, method, body }) {
		const match = /^\/([^/]+)$/.exec(path.slice(scenarioVersionBase.length));
		if (!match || !["GET", "POST"].includes(method)) return;
		const rid = decodeURIComponent(match[1]);
		const input = method === "POST" ? await body() : undefined;
		if (method === "POST" && !isRecord(input)) return scenarioInvalid();
		if (!(await mayUseScenario(rid, input ? WRITE : READ))) return scenarioNotFound("VersionedScenarioNotFound");
		return database.transaction(() => {
			const versionedScenario: VersionedScenario | undefined = readRow("scenarios", "scenario", rid);
			if (!versionedScenario?.latest) return scenarioNotFound("VersionedScenarioNotFound");
			if (!input) return json({ versionedScenario });
			const scenarioRid = writeScenarioVersion(input, rid);
			writeRow("scenarios", "scenario", rid, { ...versionedScenario, latest: scenarioRid });
			return json({ versionedScenarioRid: rid, scenarioRid });
		})();
	},
} satisfies Service;

export const scenarios = {
	name: "vertex-scenarios",
	prefix: "/opus-server/api/scenarios/v2",
	async handle({ path, method, body }) {
		const rest = path.slice("/opus-server/api/scenarios/v2".length);
		if (method === "POST" && ["/versioned", "/versioned/temporary", "/versioned/temporary/save"].includes(rest)) {
			const input = await body();
			if (!isRecord(input)) return scenarioInvalid();
			if (typeof input.versionedScenarioRid === "string" && !(await mayUseScenario(input.versionedScenarioRid, WRITE))) return scenarioNotFound("VersionedScenarioNotFound");
			if (typeof input.parentRid === "string") await assertAccess(input.parentRid, WRITE);
			return database.transaction(() => {
				if (rest === "/versioned/temporary/save") {
					if (typeof input.versionedScenarioRid !== "string") return scenarioInvalid();
					const rid = input.versionedScenarioRid;
					const existing: VersionedScenario | undefined = readRow("scenarios", "scenario", rid);
					if (!existing?.latest) return scenarioNotFound("VersionedScenarioNotFound");
					writeRow("scenarios", "scenario", rid, {
						...existing,
						temporary: false,
						name: input.name ?? existing.name,
						parentRid: input.parentRid ?? existing.parentRid,
					});
					return json({ versionedScenarioRid: rid, scenarioRid: existing.latest });
				}
				const versionedScenarioRid = `ri.opus.main.versioned-scenario.${crypto.randomUUID()}`;
				const scenarioRid = writeScenarioVersion(input, versionedScenarioRid);
				writeRow("scenarios", "scenario", versionedScenarioRid, {
					versionedScenarioRid,
					latest: scenarioRid,
					temporary: rest === "/versioned/temporary",
					name: input.name,
					parentRid: input.parentRid,
					createdBy: currentUser().id,
				});
				return json({ versionedScenarioRid, scenarioRid });
			})();
		}
		if (method === "POST" && rest === "/scenario") {
			const input = await body();
			if (!isRecord(input) || !isRecord(input.scenario))
				return scenarioInvalid();
			const scenarioRid = `ri.opus.main.scenario.${crypto.randomUUID()}`;
			const scenario = {
				actions: [],
				modelGraphLocator: { type: "none", none: {} },
				forkOverrides: {},
				...input.scenario,
				createdBy: me.id,
				scenarioRid,
			};
			writeRow("scenarios", "scenario", scenarioRid, scenario);
			return json({ scenario });
		}
		if (method === "POST" && rest === "/scenario/save") {
			const input = await body();
			if (!isRecord(input) || !isRecord(input.scenario))
				return scenarioInvalid();
			const scenarioRid =
				typeof input.scenario.scenarioRid === "string"
					? input.scenario.scenarioRid
					: `ri.opus.main.scenario.${crypto.randomUUID()}`;
			const stored = readRow("scenarios", "scenario", scenarioRid);
			if (createdByOther(stored)) return permissionDenied();
			const scenario = {
				actions: [],
				modelGraphLocator: { type: "none", none: {} },
				forkOverrides: {},
				...input.scenario,
				createdBy: stored ? stored.createdBy : me.id,
				scenarioRid,
			};
			writeRow("scenarios", "scenario", scenarioRid, scenario);
			return json({ scenario });
		}
		const scenarioMatch = rest.match(/^\/scenario\/([^/]+)$/);
		if (method === "GET" && scenarioMatch) {
			const scenario = readRow(
				"scenarios",
				"scenario",
				decodeURIComponent(scenarioMatch[1]),
			);
			return scenario?.scenarioRid ? json({ scenario }) : scenarioNotFound("ScenarioNotFound");
		}
		if (method === "POST" && rest === "/run") {
			const input = await body();
			if (!isRecord(input) || typeof input.scenarioRid !== "string")
				return scenarioInvalid();
			if (!readRow("scenarios", "scenario", input.scenarioRid))
				return scenarioNotFound("ScenarioNotFound");
			const scenarioRunRid = `ri.opus.main.scenario-run.${crypto.randomUUID()}`;
			const scenarioRun = {
				scenarioRunRid,
				scenarioRid: input.scenarioRid,
				domains: input.domains ?? {},
				asOf: input.asOf ?? new Date().toISOString(),
				...(input.role ? { chainingRole: input.role } : {}),
				createdBy: me.id,
				createdAt: new Date().toISOString(),
			};
			writeRow("scenario_runs", "run", scenarioRunRid, scenarioRun);
			return json({ scenarioRun });
		}
		if (method === "POST" && rest === "/run/save") {
			const input = await body();
			if (!isRecord(input) || !isRecord(input.scenarioRun))
				return scenarioInvalid();
			const scenarioRunRid =
				typeof input.scenarioRun.scenarioRunRid === "string"
					? input.scenarioRun.scenarioRunRid
					: `ri.opus.main.scenario-run.${crypto.randomUUID()}`;
			if (typeof input.scenarioRun.scenarioRid !== "string")
				return scenarioInvalid();
			if (!readRow("scenarios", "scenario", input.scenarioRun.scenarioRid))
				return scenarioNotFound("ScenarioNotFound");
			const stored = readRow("scenario_runs", "run", scenarioRunRid);
			if (createdByOther(stored)) return permissionDenied();
			const scenarioRun = {
				domains: {},
				createdAt: new Date().toISOString(),
				...input.scenarioRun,
				createdBy: stored?.createdBy ?? me.id,
				scenarioRunRid,
			};
			writeRow("scenario_runs", "run", scenarioRunRid, scenarioRun);
			return json({ scenarioRun });
		}
		const applyMatch = rest.match(/^\/scenario\/([^/]+)\/apply$/);
		if (method === "POST" && applyMatch) {
			const scenarioRid = decodeURIComponent(applyMatch[1]);
			const scenario = readRow("scenarios", "scenario", scenarioRid);
			if (!scenario) return scenarioNotFound("ScenarioNotFound");
			const forkRid = createForkRid();
			const fork = {
				objectProperties:
					isRecord(scenario.forkOverrides) && isRecord(scenario.forkOverrides.objectProperties)
						? scenario.forkOverrides.objectProperties
						: {},
				editedSeries:
					isRecord(scenario.forkOverrides) && isRecord(scenario.forkOverrides.seriesOverrides)
						? scenario.forkOverrides.seriesOverrides
						: {},
			};
			writeRow("forks", "fork", forkRid, fork);
			return json(forkView(forkRid, fork));
		}
		const runMatch = rest.match(/^\/run\/([^/]+)(?:\/(result|debug))?$/);
		if (method !== "GET" || !runMatch) return undefined;
		const run = readRow("scenario_runs", "run", decodeURIComponent(runMatch[1]));
		if (!run) return scenarioNotFound("ScenarioRunNotFound");
		if (runMatch[2] === "result") return json({ result: executeRun(run).result });
		if (runMatch[2] === "debug") return json({ nodes: executeRun(run).nodes });
		const { execution, ...scenarioRun } = run;
		return json({ scenarioRun });
	},
} satisfies Service;

export const forks = {
	name: "vertex-forks",
	prefix: "/opus-server/api/fork",
	async handle({ path, method, body }) {
		const rest = path.slice("/opus-server/api/fork".length);
		const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "ForkService:InvalidRequest" }, { status: 400 });
		if (rest === "" && method === "POST") {
			const input = await body();
			if (!isRecord(input)) return invalid();
			const forkRid = createForkRid();
			const fork = isRecord(input.fork) ? input.fork : input;
			await kvSet("vertex-forks", forkRid, { ...fork, status: fork.status ?? "OPEN" });
			return json({ forkRid });
		}
		const match = rest.match(/^\/([^/]+)(?:\/(status|view|v2\/view))?$/);
		if (!match || !["GET", "POST"].includes(method)) return undefined;
		if (method === "POST" && match[2] && match[2] !== "status") return undefined;
		const forkRid = decodeURIComponent(match[1]);
		const fork = await kvGet<Record<string, unknown>>("vertex-forks", forkRid) ?? readRow("forks", "fork", forkRid);
		if (!fork)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "ForkService:ForkNotFound" },
				{ status: 404 },
			);
		if (method === "POST") {
			const input = await body();
			const isStatus = match[2] === "status";
			if (!isRecord(input) && !(isStatus && typeof input === "string")) return invalid();
			const patch = isStatus ? { status: input } : isRecord(input.fork) ? input.fork : input;
			await pg`insert into kv (namespace, key, value) values ('vertex-forks', ${forkRid}, ${{ ...fork, ...patch }})
				on conflict (namespace, key) do update set value = kv.value || ${patch}::jsonb, updated_at = now()`;
			return new Response(null, { status: 204 });
		}
		if (match[2] === "status") return json(fork.status ?? "OPEN");
		if (!match[2]) return json({ ...fork, forkRid });
		return json(forkView(forkRid, fork));
	},
} satisfies Service;

export const aiFdeModelGraphs: Service = {
	name: "ai-fde-model-graphs",
	prefix: "/ai-fde/api/model-graph",
	handle: (ctx) => modelGraphs.handle({ ...ctx, path: ctx.path.replace("/ai-fde/api/model-graph", "/opus-server/api/model-graph") }),
};

export const scenarioModel = {
	name: "vertex-scenario-model",
	prefix: "/opus-server/api/scenario-model",
	async handle({ path, method, body }) {
		if (path !== "/opus-server/api/scenario-model/metadata" || method !== "POST") return;
		const locator = (await body())?.modelGraph;
		if (!isRecord(locator)) return scenarioInvalid();
		const rid = locator.type === "modelGraphRid" ? locator.modelGraphRid : locator.type === "latest" ? locator.latest : locator.type === "versioned" && isRecord(locator.versioned) ? locator.versioned.rid : undefined;
		const graph = typeof rid === "string" ? readRow("model_graphs", "definition", rid) : undefined;
		if (!graph) return json({ type: "failed", failed: { message: "Model graph not found" } });
		const domains = Object.fromEntries(Object.entries(graph.domains ?? {}).flatMap(([key, value]) => {
			if (!isRecord(value)) return [];
			const id = typeof value.id === "string" ? value.id : key;
			return [[id, { ...value, id, name: value.name ?? id }]];
		}));
		return json({ type: "success", success: { domains } });
	},
} satisfies Service;

export const modelGraphs = {
	name: "vertex-model-graphs",
	prefix: "/opus-server/api/model-graph",
	async handle({ path, method, body }) {
		const rest = path.slice("/opus-server/api/model-graph".length);
		if (method === "POST" && (rest === "" || rest === "/temporary")) {
			const input = await body();
			if (
				!input?.nodes ||
				typeof input.nodes !== "object" ||
				Array.isArray(input.nodes) ||
				!Array.isArray(input.edges)
			)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "ModelGraphService:InvalidGraph",
					},
					{ status: 400 },
				);
			const modelGraphRid = `ri.opus.main.model-graph.${crypto.randomUUID()}`;
			database
				.query("INSERT INTO model_graphs (rid, definition) VALUES (?, ?)")
				.run(modelGraphRid, JSON.stringify({ ...input, modelGraphRid }));
			claim(modelGraphRid, "model-graph");
			return json(modelGraphRid);
		}
		const runGraph = rest.match(/^\/scenario\/run\/([^/]+)$/);
		if (method === "GET" && runGraph) {
			const run = readRow(
				"scenario_runs",
				"run",
				decodeURIComponent(runGraph[1]),
			);
			const scenario = run
				? readRow("scenarios", "scenario", run.scenarioRid)
				: undefined;
			const locator = scenario?.modelGraphLocator;
			const graph =
				locator?.type === "modelGraphRid"
					? readRow("model_graphs", "definition", locator.modelGraphRid)
					: undefined;
			return json(graph ?? null);
		}
		if (method !== "GET" || !/^\/[^/]+$/.test(rest)) return undefined;
		const row = database
			.query("SELECT definition FROM model_graphs WHERE rid = ?")
			.get(decodeURIComponent(rest.slice(1))) as { definition: string } | null;
		if (!row)
			return json(
				{
					errorCode: "NOT_FOUND",
					errorName: "ModelGraphService:GraphNotFound",
				},
				{ status: 404 },
			);
		return json(JSON.parse(row.definition));
	},
} satisfies Service;

onDemoPurge(() => {
	for (const row of database.query("SELECT rid, resource FROM graphs").all() as { rid: string; resource: string }[]) {
		const resource = JSON.parse(row.resource);
		if (resource.parent !== "ri.compass.main.folder.airline-ops" || resource.name !== "Fleet network") continue;
		database.run("DELETE FROM graphs WHERE rid = ?", [row.rid]);
		graphs.delete(row.rid);
	}
});
