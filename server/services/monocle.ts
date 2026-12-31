import { kvGet, kvSet, pg, transaction } from "../db";
import { authorize, WRITE } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { datasetCode } from "../lib/dataset-code";
import { datasetHead } from "../lib/dataset-staleness";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import {
	depths,
	intersection,
	isKnownRid,
	lineageEdges,
	linksOf,
	visibleLineageEdges,
} from "../lib/dataset-lineage";
import { monocleQuery } from "../lib/monocle-query";
import { branches, byRid, me, resources, transactions } from "../lib/store";
import { monocleMake } from "../lib/monocle-make";
import { json, type Service } from "../router";
import { isTrashed } from "./compass";

const prefix = "/monocle/api";
let refreshStartTimeEpoch = Date.now();
let refreshVersion = 1;
type SavedGraph = {
	rid: string;
	name: string;
	parentFolder: string;
	graph: Record<string, unknown>;
	version: string;
	canWrite: boolean;
	graphType: string;
	errorNodes: unknown[];
	createdAt: string;
	updatedAt: string;
	expiresAt?: number;
	createdBy?: string;
};
type MonocleState = {
	settings: Record<string, unknown>;
	graphs: Record<string, SavedGraph>;
};
const quickShareTtl =
	Number(process.env.FOSSANTIR_MONOCLE_QUICK_SHARE_TTL_MS) ||
	7 * 24 * 60 * 60 * 1000;
const getState = async (): Promise<MonocleState> =>
	(await kvGet<MonocleState>("monocle", "state")) ?? {
		settings: {},
		graphs: {},
	};
const refreshKeys = new Set(["lineageSnapshot", "refreshStartTimeEpoch", "refreshVersion"]);
const splitSettings = (settings: Record<string, unknown>) => {
	const entries = Object.entries(settings);
	return {
		own: Object.fromEntries(entries.filter(([key]) => !refreshKeys.has(key))),
		refresh: Object.fromEntries(entries.filter(([key]) => refreshKeys.has(key))),
	};
};
const setState = async (state: MonocleState) => kvSet("monocle", "state", state);
const expired = (graph: SavedGraph) =>
	graph.expiresAt !== undefined && graph.expiresAt <= Date.now();
const mayWriteGraph = async (graph: SavedGraph) => {
	if (graph.graphType !== "QUICK_SHARE") return (await authorize(graph.rid, WRITE)).allowed;
	const { id, isAdmin } = currentUser();
	return isAdmin || !graph.createdBy || graph.createdBy === id;
};
const publicGraph = async ({ expiresAt: _expiresAt, createdBy: _createdBy, ...graph }: SavedGraph) => ({
	...graph,
	canWrite: await mayWriteGraph({ createdBy: _createdBy, ...graph }),
});
const register = (graph: SavedGraph) => {
	const resource = byRid(graph.rid);
	if (resource) {
		resource.name = graph.name;
		resource.updatedAt = graph.updatedAt;
		return;
	}
	resources.push({
		rid: graph.rid,
		name: graph.name,
		parent: graph.parentFolder,
		type: "monocle-graph" as never,
		createdBy: me.id,
		createdAt: graph.createdAt,
		updatedAt: graph.updatedAt,
	});
};
getState().then(async (state) => {
	let dirty = false;
	for (const graph of Object.values(state.graphs)) {
		if (expired(graph)) {
			delete state.graphs[graph.rid];
			dirty = true;
		} else if (graph.graphType !== "QUICK_SHARE") {
			register(graph);
		}
	}
	if (dirty) await setState(state);
});

type MonitoredItem = {
	type: string;
	build?: { id?: string; buildRid?: string };
	check?: { id?: string; checkRid?: string };
};
const monitoredKeyOf = (userId: string) => `monitored-items:${userId}`;
const loadMonitoredItems = async (userId: string): Promise<MonitoredItem[]> =>
	(await kvGet<MonitoredItem[]>("monocle", monitoredKeyOf(userId))) ?? [];
const saveMonitoredItems = (userId: string, items: MonitoredItem[]) =>
	kvSet("monocle", monitoredKeyOf(userId), items);
const monitoredKey = (item: MonitoredItem) =>
	item.build?.buildRid ?? item.check?.checkRid;
const monitoredId = (item: MonitoredItem) => item.build?.id ?? item.check?.id;

export default {
	name: "monocle",
	prefix,
	async handle(ctx) {
		const { path, method, body, url } = ctx;
		const make = await monocleMake(ctx);
		if (make) return make;
		const route = path.slice(prefix.length);
		if (route === "/settings/builder") {
			const key = currentUser().id;
			if (method === "GET") return json((await kvGet("monocle-builder", key)) ?? null);
			if (method === "PUT") {
				await kvSet("monocle-builder", key, (await body()) ?? null);
				return json(null);
			}
		}
		const state = await getState();
		const persist = async () => setState(state);
		const liveGraph = async (rid: string) => {
			const graph = state.graphs[rid];
			if (!graph) return undefined;
			if (!expired(graph)) return graph;
			delete state.graphs[rid];
			await persist();
			return undefined;
		};

		if (method === "POST" && route === "/graphql") {
			const result = await monocleQuery(await body());
			if (result) return json(result);
			return json(
				{ errors: [{ message: "Unsupported Monocle query" }] },
				{ status: 400 },
			);
		}
		if (method === "POST" && route === "/links") {
			const request = await body();
			const edges = await visibleLineageEdges();
			return json({
				nodes: [...new Set<string>(
					Array.isArray(request?.resourceIdentifiers)
						? request.resourceIdentifiers.filter((rid: unknown) => typeof rid === "string" && isKnownRid(rid))
						: [],
				)].map(
					(resourceIdentifier: string) => ({
						resourceIdentifier,
						links: linksOf(edges, resourceIdentifier),
					}),
				),
			});
		}
		if (method === "POST" && route === "/datasets/exist") {
			const request = await body().catch(() => ({}));
			const rids = url.searchParams
				.getAll("rids")
				.flatMap((value) => value.split(","))
				.filter(Boolean);
			const wanted = [
				request?.branch,
				...(request?.fallbackBranches ?? []),
			].filter((name): name is string => typeof name === "string");
			return json(
				Object.fromEntries(
					rids.map((rid) => [
						rid,
						byRid(rid)?.type === "dataset" &&
							(wanted.length === 0 ||
								branches.some(
									(branch) =>
										branch.datasetRid === rid && wanted.includes(branch.id),
								)),
					]),
				),
			);
		}
		if (method === "POST" && route === "/datasets/for/branches") {
			const request = await body();
			const names = new Set<string>();
			for (const rid of request?.datasets ?? [])
				for (const branch of branches)
					if (branch.datasetRid === rid) names.add(branch.id);
			return json({ branches: [...names].sort() });
		}
		const exists = route.match(/^\/datasets\/([^/]+)\/exists$/);
		if (method === "POST" && exists)
			return json(byRid(decodeURIComponent(exists[1]))?.type === "dataset");
		if (method === "POST" && route === "/staleness") {
			const request = await body();
			const edges = await visibleLineageEdges();
			const branch = request.branch ?? "master";
			const isNewer = (input: string, target: string) => {
				const source = datasetHead(input, branch);
				const own = datasetHead(target, branch);
				return Boolean(source && (!own || (source.closedAt ?? source.startedAt) > (own.closedAt ?? own.startedAt)));
			};
			const cause = (stale: boolean) => stale ? { isDataOutOfDate: true, isCodeOutOfDate: false, isWorkerProvidedOutOfDate: false } : null;
			return json({
				staleness: Object.fromEntries((request.rids ?? []).filter(isKnownRid).map((rid: string) => {
					const parents = edges.filter((edge) => edge.to === rid && edge.kind !== "ontology").map((edge) => edge.from);
					const ancestors = [...depths(edges, [rid], "up").keys()].filter((ancestor) => ancestor !== rid);
					return [rid, {
						parentOutOfDateCause: cause(parents.some((parent) => isNewer(parent, rid))),
						ancestorOutOfDateCause: cause(ancestors.some((ancestor) => isNewer(ancestor, rid))),
					}];
				})),
			});
		}
		if (
			method === "POST" &&
			["/graph", "/graph/quick-save", "/graph/v3", "/graph/v3/quick-save"].includes(route)
		) {
			const request = await body();
			const quick = route.endsWith("quick-save");
			const graph = quick ? request : request.graph;
			if (request.rid && !(await liveGraph(request.rid)))
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Monocle:GraphNotFound" },
					{ status: 404 },
				);
			const name = quick ? "Shared graph" : request.name;
			const parentFolder = quick
				? "ri.compass.main.folder.home"
				: (request.parentFolder ??
					(await liveGraph(request.rid))?.parentFolder);
			if (
				!graph?.graphNodes ||
				typeof name !== "string" ||
				!name.trim() ||
				name.includes("/") ||
				!byRid(parentFolder)?.type.startsWith("compass-")
			)
				return json(
					{ errorCode: "INVALID_ARGUMENT", errorName: "Monocle:InvalidGraph" },
					{ status: 400 },
				);
			const existing = request.rid
				? await liveGraph(request.rid)
				: Object.values(state.graphs).find(
						(value) =>
							!expired(value) &&
							value.name === name &&
							value.parentFolder === parentFolder &&
							!quick,
					);
			if (
				existing &&
				!request.force &&
				(request.oldVersion ?? request.version) !== existing.version
			)
				return json(
					{ errorCode: "CONFLICT", errorName: "Monocle:GraphConflict" },
					{ status: 409 },
				);
			if (existing && !(await mayWriteGraph(existing))) return permissionDenied(undefined, { rid: existing.rid });
			const stamp = new Date().toISOString();
			const saved: SavedGraph = {
				rid: existing?.rid ?? `ri.monocle.main.graph.${crypto.randomUUID()}`,
				name,
				parentFolder,
				graph,
				version: crypto.randomUUID(),
				canWrite: true,
				graphType: quick ? "QUICK_SHARE" : "COMPASS",
				errorNodes: [],
				createdAt: existing?.createdAt ?? stamp,
				updatedAt: stamp,
				createdBy: existing?.createdBy ?? currentUser().id,
				...(quick ? { expiresAt: Date.now() + quickShareTtl } : {}),
			};
			state.graphs[saved.rid] = saved;
			await persist();
			if (!quick) register(saved);
			return json(await publicGraph(saved));
		}
		const graphRoute = route.match(/^\/graph\/(?:(v2|v3)\/)?([^/]+)$/);
		if (method === "GET" && graphRoute) {
			const graph = await liveGraph(decodeURIComponent(graphRoute[2]));
			const configuration = graph?.graph.datasetBranchConfiguration as
				| { branch?: string; fallbackBranches?: string[] }
				| undefined;
			return graph
				? json(graphRoute[1] === "v3" || !configuration ? await publicGraph(graph) : {
						...(await publicGraph(graph)),
						graph: { ...graph.graph, branch: configuration.branch, fallbackBranches: configuration.fallbackBranches },
					})
				: json(
						{ errorCode: "NOT_FOUND", errorName: "Monocle:GraphNotFound" },
						{ status: 404 },
					);
		}
		if (method === "GET" && route.startsWith("/graph/writePermission/")) {
			const graph = await liveGraph(route.slice("/graph/writePermission/".length));
			return json(Boolean(graph && (await mayWriteGraph(graph))));
		}
		if (method === "GET" && (route === "/refresh" || route === "/refresh/status")) {
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(7155055)`;
				const state = await getState();
				if (route === "/refresh") {
					refreshStartTimeEpoch = Math.max(Date.now(), refreshStartTimeEpoch + 1, Number(state.settings.refreshStartTimeEpoch ?? 0) + 1);
					refreshVersion = Number(state.settings.refreshVersion ?? refreshVersion) + 1;
					state.settings.lineageSnapshot = lineageEdges();
					state.settings.refreshStartTimeEpoch = refreshStartTimeEpoch;
					state.settings.refreshVersion = refreshVersion;
					await setState(state);
				}
				const start = Number(state.settings.refreshStartTimeEpoch) || refreshStartTimeEpoch;
				const version = String(state.settings.refreshVersion ?? refreshVersion);
				return json({ refreshStartTimeEpoch: start, refreshing: false, version });
			});
		}
		if (method === "GET" && route === "/settings/monitored-items")
			return json({ items: await loadMonitoredItems(currentUser().id) });
		if (method === "POST" && route === "/settings/monitored-items") {
			const owner = currentUser().id;
			const stored = await loadMonitoredItems(owner);
			const request = await body();
			const incoming: MonitoredItem[] = Array.isArray(request?.items)
				? request.items
				: [];
			for (const item of incoming) {
				const key = monitoredKey(item);
				if (!key || stored.some((saved) => monitoredKey(saved) === key))
					continue;
				const id = crypto.randomUUID();
				stored.push(
					item.build
						? { ...item, build: { ...item.build, id } }
						: { ...item, check: { ...item.check, id } },
				);
			}
			await saveMonitoredItems(owner, stored);
			return json(null);
		}
		if (method === "DELETE" && route === "/settings/monitored-items") {
			const owner = currentUser().id;
			const stored = await loadMonitoredItems(owner);
			const request = await body();
			const ids: string[] = request?.ids ?? [];
			const next = request?.removeAllStoredItems
				? []
				: stored.filter(
						(item) => !ids.includes(monitoredId(item) ?? ""),
					);
			await saveMonitoredItems(owner, next);
			return json(null);
		}
		if (method === "POST" && route === "/table/metadata-status") {
			const request = await body();
			return json(
				Object.fromEntries(
					(request.metadataRequest?.tableIds ?? []).flatMap((rid: string) => {
						const resource = byRid(rid);
						if (resource?.type !== "dataset") return [];
						const transaction = transactions.findLast(
							(value) =>
								value.datasetRid === rid &&
								value.branchId === request.metadataRequest.branch &&
								value.status === "COMMITTED",
						);
						return [
							[
								rid,
								{
									rid,
									branch: request.metadataRequest.branch,
									isOnBranch: Boolean(transaction),
									materializedBranch: transaction?.branchId,
									materializedTime: transaction?.closedAt,
									resourceInfo: { rid, name: resource.name, isInTrash: isTrashed(resource) },
									codeInfo: { tableType: "RAW_TABLE" },
								},
							],
						];
					}),
				),
			);
		}
		if (method === "POST" && route === "/table/code2") {
			const request = await body();
			if (!["dataset", "restricted-view"].includes(byRid(request.tableId)?.type ?? ""))
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Monocle:DatasetNotFound" },
					{ status: 404 },
				);
			const fallbacks = Array.isArray(request.fallbackBranches) ? request.fallbackBranches : [];
			return json(await datasetCode(request.tableId, [request.branch ?? "master", ...fallbacks].map(String)));
		}
		const lineageRoots = (request: { resourceIdentifiers?: unknown }) =>
			[...new Set<string>(Array.isArray(request?.resourceIdentifiers)
				? request.resourceIdentifiers.filter((rid: unknown): rid is string => typeof rid === "string" && isKnownRid(rid))
				: [])];
		if (
			method === "POST" &&
			["/links/downstreamObjects", "/links/downstreamObjectsV2", "/links/downstreamObjectsV3"].includes(route)
		) {
			const request = await body();
			const roots = lineageRoots(request);
			const downstream = [...depths(await visibleLineageEdges(), roots, "down").keys()];
			return json(downstream.filter((rid) => !roots.includes(rid)));
		}
		if (method === "POST" && route === "/links/source") {
			const request = await body();
			const edges = await visibleLineageEdges();
			return json({
				nodes: lineageRoots(request).map((resourceIdentifier: string) => ({
					resourceIdentifier,
					links: linksOf(edges, resourceIdentifier).filter((link) => link.type === "datasetLink" && link.datasetLink?.linkDirection === "INCOMING"),
				})),
			});
		}
		if (method === "POST" && ["/links/hierarchy", "/links/hierarchyV2", "/links/hierarchyV3"].includes(route)) {
			const request = await body();
			const roots = lineageRoots(request);
			const edges = await visibleLineageEdges();
			return json({
				ancestors: Object.fromEntries(depths(edges, roots, "up")),
				descendants: request?.excludeDownstream
					? Object.fromEntries(roots.map((rid: string) => [rid, 0]))
					: Object.fromEntries(depths(edges, roots, "down")),
			});
		}
		if (method === "POST" && ["/links/intersection", "/links/intersectionV2", "/links/intersectionV3"].includes(route)) {
			const request = await body();
			const type = ["BETWEEN", "ANCESTORS", "DESCENDANTS"].includes(
				request?.type,
			)
				? request.type
				: "BETWEEN";
			const roots = lineageRoots(request);
			return json(intersection(await visibleLineageEdges(), roots, type));
		}
		if (method === "POST" && ["/links/graphV2", "/links/graphV3"].includes(route)) {
			const request = await body();
			const edges = await visibleLineageEdges();
			return json({
				nodes: lineageRoots(request)
					.map((resourceIdentifier: string) => ({
						resourceIdentifier,
						links: linksOf(edges, resourceIdentifier),
					})),
			});
		}
		if (route === "/settings") {
			const caller = currentUser();
			if (method === "GET") {
				const stored =
					caller.id === LEGACY_USER_ID
						? splitSettings(state.settings).own
						: ((await kvGet<Record<string, unknown>>(
								"monocle-user-settings",
								caller.id,
							)) ?? {});
				return json({ settings: stored });
			}
			if (method === "PUT") {
				const request = await body();
				const next = request?.settings ?? {};
				if (caller.id === LEGACY_USER_ID) {
					await transaction(async () => {
						await pg`select pg_advisory_xact_lock(7155055)`;
						const latest = await getState();
						latest.settings = { ...splitSettings(next).own, ...splitSettings(latest.settings).refresh };
						await setState(latest);
					});
				} else {
					await kvSet("monocle-user-settings", caller.id, next);
				}
				return new Response(null, { status: 204 });
			}
		}
		return undefined;
	},
} satisfies Service;
