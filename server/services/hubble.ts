import { kvGet, kvSet } from "../db";
import { assertAccess, requireWrite } from "../lib/access";
import { conflict, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser, LEGACY_USER_ID } from "../lib/current-user";
import { cachedRowCount, isVirtual } from "../lib/dataset-rows";
import {
	byRid,
	childrenOf,
	filesOf,
	me,
	now,
	type Resource,
	resources,
	scheduleFlush,
	schemaOf,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import { isTrashed, pathOf } from "./compass";
import objectSetService, {
	aggregateObjectSet,
	objectSetResultTypes,
	pageObjectSet,
	suggestObjectSet,
} from "./object-set-service";
import { getInsightWorkbook } from "./insight";
import { objectTypes } from "./phonograph2-objects";

type LineageNode = {
	rid: string;
	name: string;
	type: string;
	parent: string | null;
	columns: Array<{ name: string; type: string; nullable: boolean }>;
	rowCount: number;
	lastBuiltAt: string | null;
};
type LineageEdge = {
	id: string;
	source: string;
	target: string;
	kind: string;
	label: string;
};

type Doc = Record<string, any>;

const getMap = async <T>(key: string) => new Map<string, T>(Object.entries((await kvGet<Record<string, T>>("hubble", key)) ?? {}));
const setMap = async <T>(key: string, map: Map<string, T>) => await kvSet("hubble", key, Object.fromEntries(map));

const ridOf = (kind: string) => `ri.hubble.main.${kind}.${crypto.randomUUID()}`;

const edgeDefs = [
	{
		source: "airports",
		target: "flights",
		kind: "join",
		label: "flights.origin = airports.code",
	},
	{
		source: "customers",
		target: "orders",
		kind: "join",
		label: "orders.customer_id = customers.customer_id",
	},
	{
		source: "products",
		target: "orders",
		kind: "join",
		label: "orders.product_id = products.product_id",
	},
	{
		source: "customers",
		target: "events",
		kind: "join",
		label: "events.customer_id = customers.customer_id",
	},
];

const datasetNodes = () =>
	resources
		.filter((x) => x.type === "dataset")
		.map<LineageNode>((x) => {
			const txns = txnsOf(x.rid).filter((t) => t.status === "COMMITTED");
			const rows = isVirtual(x.rid)
				? cachedRowCount(x.rid)
				: filesOf(x.rid).reduce(
						(n, f) =>
							n + Math.max(f.content.split("\n").filter(Boolean).length - 1, 0),
						0,
					);
			return {
				rid: x.rid,
				name: x.name,
				type: "dataset",
				parent: x.parent,
				columns: schemaOf(x.rid)?.fields ?? [],
				rowCount: rows,
				lastBuiltAt: txns.at(-1)?.closedAt ?? null,
			};
		});

const graph = () => {
	const nodes = datasetNodes();
	const byName = new Map(nodes.map((n) => [n.name, n.rid]));
	const edges = edgeDefs.flatMap<LineageEdge>((e) => {
		const source = byName.get(e.source);
		const target = byName.get(e.target);
		if (!source || !target) return [];
		return [
			{
				id: `${source}->${target}`,
				source,
				target,
				kind: e.kind,
				label: e.label,
			},
		];
	});
	return { nodes, edges };
};

const walk = (start: string, direction: "upstream" | "downstream") => {
	const { nodes, edges } = graph();
	const seen = new Set<string>();
	const queue = [start];
	while (queue.length) {
		const cur = queue.shift()!;
		for (const e of edges) {
			const next =
				direction === "upstream"
					? e.target === cur
						? e.source
						: null
					: e.source === cur
						? e.target
						: null;
			if (!next || seen.has(next)) continue;
			seen.add(next);
			queue.push(next);
		}
	}
	const ids = new Set([start, ...seen]);
	return {
		root: start,
		nodes: nodes.filter((n) => ids.has(n.rid)),
		edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
	};
};

const stashWorkbookRid = (stash: Doc) =>
	stash.context?.saved?.savedWorkbookRid ?? stash.metadata?.workbookRid;
const stashUpdatedAt = (stash: Doc) =>
	String(stash.metadata?.updatedAt ?? stash.metadata?.createdAt ?? "");
const stashVisible = (stash: Doc) => stash.metadata?.visibility !== "hidden";

const mayEdit = (doc: Doc | undefined) => {
	const user = currentUser();
	return !doc || user.isAdmin || doc.createdBy === user.id;
};



const saveResource = async (rid: string, type: Resource["type"], request: Doc) => {
	if (typeof request.path !== "string") return undefined;
	const path = request.path.replace(/\/+$/, "") || "/";
	const parent = resources.find(
		(item) => ["compass-folder", "compass-project"].includes(item.type) && !isTrashed(item) && pathOf(item) === path,
	);
	if (!parent) return resourceNotFound("Hubble:ParentNotFound", { path });
	await requireWrite(parent.rid);
	const name = String(request.name ?? "").trim();
	if (!name || name.includes("/")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Hubble:InvalidName" }, 400);
	if (childrenOf(parent.rid).some((item) => item.name === name && !isTrashed(item)))
		return conflict("Compass:DuplicateName", { name });
	const stamp = now();
	resources.push({ rid, name, type, parent: parent.rid, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	scheduleFlush();
	return undefined;
};

const svc: Service = {
	name: "hubble",
	prefix: "/hubble-server/api",
	handle: async (ctx) => {
		const objects = await getMap<Doc>("objects");
		const explorations = await getMap<Doc>("explorations");
		const layouts = await getMap<Doc>("layouts");
		const defaultLayouts = await getMap<string>("defaultLayouts");
		const comparisons = await getMap<Doc>("comparisons");
		const configs = await getMap<Doc>("configs");
		const layoutSelections = await getMap<string>("layoutSelections");
		const latestVersions = await getMap<string>("latestVersions");
		const preferences = await getMap<Record<string, unknown>>("preferences");
		const workbookStashes = await getMap<Doc>("workbookStashes");

		const { path, method, body, url } = ctx;
		const rest = path.slice("/hubble-server/api".length);
		const seg = rest.split("/").filter(Boolean);
		const input = async () => ((await body()) as Doc) ?? {};

		if (
			seg[0] === "insight" &&
			seg[1] === "workbook-stash" &&
			method === "POST"
		) {
			const request = await input();
			if (seg[2] === "save") {
				if (!Array.isArray(request.tabs) || !request.context?.branch) {
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "WorkbookStash:InvalidWorkbook",
						},
						{ status: 400 },
					);
				}
				const locator = crypto.randomUUID();
				const timestamp = now();
				const stash = {
					locator,
					tabs: request.tabs,
					metadata: {
						visibility: "visible",
						...request.metadata,
						createdAt: timestamp,
						updatedAt: timestamp,
						createdBy: me.id,
						updatedBy: me.id,
					},
					context: request.context,
				};
				workbookStashes.set(locator, stash);
				await setMap("workbookStashes", workbookStashes);
				return json({ locator });
			}
			const owned = (locator: unknown) => {
				const stash = typeof locator === "string" ? workbookStashes.get(locator) : undefined;
				return stash?.metadata?.createdBy === currentUser().id ? stash : undefined;
			};
			const mine = new Map([...workbookStashes].filter(([locator]) => owned(locator)));
			if (seg[2] === "load") {
				const stash = owned(request.locator);
				if (!stash)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "WorkbookStash:WorkbookStashNotFound",
						},
						{ status: 404 },
					);
				const saved = stash.context.saved;
				const workbook = saved && getInsightWorkbook(saved.savedWorkbookRid);
				const current = workbook?.currentVersion === saved?.parentWorkbookVersion ? "UP_TO_DATE" : "STALE";
				return json({
					...stash,
					parentWorkbookVersionStatus: saved ? (workbook ? current : "MISSING") : undefined,
					isCreator: stash.metadata.createdBy === me.id,
					isBranchMismatch:
						JSON.stringify(stash.context.branch) !==
						JSON.stringify(request.callerBranch),
				});
			}
			if (seg[2] === "update") {
				const locator = request.locator;
				const existing = owned(locator);
				if (!existing)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "WorkbookStash:WorkbookStashNotFound",
						},
						{ status: 404 },
					);
				const stash = {
					...existing,
					tabs: request.tabs ?? existing.tabs,
					metadata: {
						...existing.metadata,
						...request.metadata,
						updatedAt: now(),
						updatedBy: me.id,
					},
					context: request.context ?? existing.context,
				};
				workbookStashes.set(locator, stash);
				await setMap("workbookStashes", workbookStashes);
				return json({ locator });
			}
			if (seg[2] === "update-visibility") {
				const locator = request.locator;
				const existing = owned(locator);
				if (!existing)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "WorkbookStash:WorkbookStashNotFound",
						},
						{ status: 404 },
					);
				workbookStashes.set(locator, {
					...existing,
					metadata: {
						...existing.metadata,
						visibility: request.visibility ?? request.state ?? "visible",
						updatedAt: now(),
						updatedBy: me.id,
					},
				});
				await setMap("workbookStashes", workbookStashes);
				return json({});
			}
			if (seg[2] === "recents") {
				const visible = [...mine.values()]
					.filter(stashVisible)
					.toSorted((a, b) =>
						stashUpdatedAt(b).localeCompare(stashUpdatedAt(a)),
					);
				if (seg[3] === "draft" && seg[4] === "drop") {
					for (const [locator, stash] of mine)
						if (
							!stashWorkbookRid(stash) &&
							(!request.locator || request.locator === locator)
						)
							workbookStashes.delete(locator);
					await setMap("workbookStashes", workbookStashes);
					return json({});
				}
				if (seg[3] === "by-workbook" && seg[4] === "drop") {
					const workbookRids = new Set(
						request.workbookRids ?? request.savedWorkbookRids ?? [],
					);
					for (const [locator, stash] of mine)
						if (workbookRids.has(stashWorkbookRid(stash)))
							workbookStashes.delete(locator);
					await setMap("workbookStashes", workbookStashes);
					return json({});
				}
				if (seg[3] === "draft")
					return json(
						visible.find((stash) => !stashWorkbookRid(stash)) ?? null,
					);
				if (seg[3] === "by-workbook") {
					const workbookRids = new Set(
						request.workbookRids ?? request.savedWorkbookRids ?? [],
					);
					return json(
						Object.fromEntries(
							[...workbookRids].map((rid) => [
								rid,
								visible.filter((stash) => stashWorkbookRid(stash) === rid),
							]),
						),
					);
				}
				return json({
					stashes: visible.slice(0, request.pageSize ?? 20),
					nextPageToken: null,
				});
			}
		}

		if (seg[0] === "lineage") {
			if (seg[1] === "graph" || seg.length === 1) return json(graph());
			if (seg[1] === "nodes" && seg[2]) {
				const node = graph().nodes.find(
					(n) => n.rid === decodeURIComponent(seg[2]),
				);
				return node
					? json(node)
					: json(
							{
								errorCode: "NOT_FOUND",
								errorName: "Hubble:LineageNodeNotFound",
							},
							{ status: 404 },
						);
			}
			if ((seg[1] === "upstream" || seg[1] === "downstream") && seg[2]) {
				const rid = decodeURIComponent(seg[2]);
				if (!byRid(rid))
					return json(
						{ errorCode: "NOT_FOUND", errorName: "Hubble:LineageNodeNotFound" },
						{ status: 404 },
					);
				return json(walk(rid, seg[1]));
			}
			if (seg[1] === "batch") {
				const { rids = [] } = await input();
				return json(
					Object.fromEntries(
						(rids as string[]).map((rid) => [
							rid,
							{
								upstream: walk(rid, "upstream"),
								downstream: walk(rid, "downstream"),
							},
						]),
					),
				);
			}
			return undefined;
		}

		if (seg[0] === "user-preferences") {
			const caller = currentUser();
			if (seg.length === 2 && seg[1] === "ping" && method === "GET")
				return json("pong");
			if (
				seg.length === 3 &&
				seg[1] === "global" &&
				seg[2] === "hasWritePermissions" &&
				method === "GET"
			)
				return json(Boolean(caller.isAdmin));
			const isV1User = seg.length === 1;
			const isV1Global = seg.length === 2 && seg[1] === "global";
			const isV2User = seg.length === 2 && seg[1] === "v2";
			const isV2Global =
				seg.length === 3 && seg[1] === "v2" && seg[2] === "global";
			if (!isV1User && !isV1Global && !isV2User && !isV2Global)
				return undefined;
			const key = isV1Global
				? "global"
				: isV2Global
					? "global:v2"
					: isV2User
						? `user:v2:${caller.id}`
						: caller.id === LEGACY_USER_ID ? "user" : `user:${caller.id}`;
			if (method === "GET")
				return json(preferences.get(key) ?? { tablePreferences: [] });
			if (isV1User && method === "DELETE") {
				preferences.delete(key);
				preferences.delete(`user:v2:${caller.id}`);
				await setMap("preferences", preferences);
				return json(null);
			}
			const isWrite =
				((isV1User || isV1Global) && method === "POST") ||
				((isV2User || isV2Global) && method === "PUT");
			if (!isWrite) return undefined;
			if ((isV1Global || isV2Global) && !caller.isAdmin)
				return permissionDenied();
			const payload = await input();
			const next = {
				...payload,
				tablePreferences: Array.isArray(payload.tablePreferences)
					? payload.tablePreferences
					: [],
			};
			preferences.set(key, next);
			await setMap("preferences", preferences);
			return json(next);
		}

		if (seg[0] === "explorations") {
			const v2 = seg[1] === "v2";
			const tail = v2 ? seg.slice(2) : seg.slice(1);

			if (tail[0] === "layouts") {
				if (tail[1] === "hasGlobalWritePermissions") return json(Boolean(currentUser().isAdmin));
				if (tail[1] === "getDefault" && tail[2]) {
					const layoutRid = defaultLayouts.get(decodeURIComponent(tail[2]));
					const layout = layoutRid ? (layouts.get(layoutRid) ?? null) : null;
					return json(v2 ? { layout } : layout);
				}
				if (tail[1] === "setDefault" && tail[2] && tail[3]) {
					if (!currentUser().isAdmin) return permissionDenied();
					const layoutRid = decodeURIComponent(tail[3]);
					if (!layouts.has(layoutRid)) return json({ errorCode: "NOT_FOUND", errorName: "Hubble:ExplorationLayoutNotFound" }, 404);
					defaultLayouts.set(decodeURIComponent(tail[2]), layoutRid);
					await setMap("defaultLayouts", defaultLayouts);
					return json({});
				}
				if (tail[1] === "get" && tail[2] && tail[3]) {
					const layout = layouts.get(decodeURIComponent(tail[3]));
					return layout
						? json({ ...layout, layout })
						: json(
								{
									errorCode: "NOT_FOUND",
									errorName: "Hubble:ExplorationLayoutNotFound",
								},
								{ status: 404 },
							);
				}
				if (method === "POST" && tail.length === 1) {
					const rid = ridOf("exploration-layout");
					const request = await input();
					const refused = await saveResource(rid, "exploration-layout", request);
					if (refused) return refused;
					const layout = {
						...request,
						rid,
						explorationLayout: request.layout ?? request.explorationLayout,
						createdBy: me.id,
						createdAt: now(),
						updatedAt: now(),
					};
					layouts.set(rid, layout);
					await setMap("layouts", layouts);
					return json({ ...layout, layout });
				}
				if (method === "PUT" && tail[1]) {
					const rid = decodeURIComponent(tail[1]);
					if (!mayEdit(layouts.get(rid))) return permissionDenied();
					const request = await input();
					const layout = {
						...(layouts.get(rid) ?? {
							rid,
							createdBy: me.id,
							createdAt: now(),
						}),
						...request,
						rid,
						createdBy: layouts.get(rid)?.createdBy ?? me.id,
						...(request.explorationLayout ? { explorationLayout: request.explorationLayout } : {}),
						updatedAt: now(),
					};
					layouts.set(rid, layout);
					await setMap("layouts", layouts);
					return json({ ...layout, layout });
				}
				return undefined;
			}

			if (tail[0] === "comparisons") {
				if (tail[1] === "get" && tail[2]) {
					const view = comparisons.get(decodeURIComponent(tail[2]));
					return view
						? json({ ...view, comparisonView: view })
						: json(
								{
									errorCode: "NOT_FOUND",
									errorName: "Hubble:ComparisonViewNotFound",
								},
								{ status: 404 },
							);
				}
				if (method === "POST" && tail.length === 1) {
					const rid = ridOf("comparison-view");
					const request = await input();
					const refused = await saveResource(rid, "comparison-view", request);
					if (refused) return refused;
					const view = {
						...request,
						rid,
						createdBy: me.id,
						createdAt: now(),
						updatedAt: now(),
					};
					comparisons.set(rid, view);
					await setMap("comparisons", comparisons);
					return json({ ...view, comparisonView: view });
				}
				if (method === "PUT" && tail[1]) {
					const rid = decodeURIComponent(tail[1]);
					if (!mayEdit(comparisons.get(rid))) return permissionDenied();
					const view = {
						...(comparisons.get(rid) ?? { rid, createdBy: me.id }),
						...(await input()),
						rid,
						createdBy: comparisons.get(rid)?.createdBy ?? me.id,
						updatedAt: now(),
					};
					comparisons.set(rid, view);
					await setMap("comparisons", comparisons);
					return json({ ...view, comparisonView: view });
				}
				return undefined;
			}

			if (["configurations", "modify"].includes(tail[0])) {
				const modifying = tail[0] === "modify";
				const type = modifying ? tail[1] : tail[1] === "get" ? tail[2] : undefined;
				if (!type) return undefined;
				const rid = decodeURIComponent(type);
				const request = await input();
				const stored = configs.get(rid) ?? { objectTypeRid: rid, enabled: true };
				const selector = modifying ? request.configSelector : request.context;
				const workspaceRid = selector?.carbonWorkspace?.carbonWorkspaceRid ?? selector?.carbonWorkspace?.workspaceRid;
				const userKey = `${rid}|user|${me.id}`;
				const workspaceKey = `${rid}|workspace|${workspaceRid}`;
				if (modifying) {
					const target = selector?.type ?? "global";
					if (target !== "user" && !currentUser().isAdmin) return permissionDenied();
					const selectedRid = request.updateType?.set?.explorationLayoutRid;
					if (!["set", "unset"].includes(request.updateType?.type) || (target === "carbonWorkspace" && typeof workspaceRid !== "string"))
						return json({ errorCode: "INVALID_ARGUMENT", errorName: "Hubble:InvalidExplorationConfig" }, 400);
					if (request.updateType.type === "set" && !layouts.has(selectedRid)) return json({ errorCode: "NOT_FOUND", errorName: "Hubble:ExplorationLayoutNotFound" }, 404);
					const [name, map, key] = target === "global"
						? (["defaultLayouts", defaultLayouts, rid] as const)
						: (["layoutSelections", layoutSelections, target === "user" ? userKey : workspaceKey] as const);
					if (request.updateType.type === "set") map.set(key, selectedRid);
					else map.delete(key);
					await setMap(name, map);
					if (target === "global" && stored.explorationConfig) {
						delete stored.explorationConfig;
						configs.set(rid, stored);
						await setMap("configs", configs);
					}
				}
				const globalRid = defaultLayouts.get(rid) ?? stored.explorationConfig?.globalLayout?.rid;
				const layoutOf = (layoutRid?: string) => (layoutRid ? layouts.get(layoutRid) : undefined) ?? null;
				const globalLayout = layoutOf(globalRid);
				const userLayout = layoutOf(layoutSelections.get(userKey));
				const contextSpecificLayout = layoutOf(layoutSelections.get(workspaceKey));
				return json({
					...stored,
					defaultLayoutRid: globalRid ?? null,
					explorationConfig: {
						globalLayout,
						userLayout,
						contextSpecificLayout,
						layoutToUse: contextSpecificLayout ?? userLayout ?? globalLayout,
					},
				});
			}

			if (tail[0] === "getExploration" && tail[1]) {
				const rid = decodeURIComponent(tail[1]);
				const found = explorations.get(rid);
				return found
					? json({ ...found, exploration: found })
					: json(
							{
								errorCode: "NOT_FOUND",
								errorName: "Explorations:ExplorationNotFound",
							},
							{ status: 404 },
						);
			}

			if (method === "POST" && tail[0]) {
				const rid = decodeURIComponent(tail[0]);
				if (!mayEdit(explorations.get(rid))) return permissionDenied();
				const request = await input();
				const exploration = {
					...request,
					versionedObjectSetRid: rid,
					layoutLocator: request.explorationLayoutLocator ?? request.layoutLocator,
					createdBy: me.id,
					createdAt: now(),
					updatedAt: now(),
				};
				explorations.set(rid, exploration);
				await setMap("explorations", explorations);
				return json({ ...exploration, exploration });
			}

			if (method === "PUT" && tail[0]) {
				const rid = decodeURIComponent(tail[0]);
				if (!mayEdit(explorations.get(rid))) return permissionDenied();
				const request = await input();
				const exploration = {
					...(explorations.get(rid) ?? {
						versionedObjectSetRid: rid,
						createdBy: me.id,
						createdAt: now(),
					}),
					...request,
					versionedObjectSetRid: rid,
					createdBy: explorations.get(rid)?.createdBy ?? me.id,
					...(request.explorationLayoutLocator ? { layoutLocator: request.explorationLayoutLocator } : {}),
					updatedAt: now(),
				};
				explorations.set(rid, exploration);
				await setMap("explorations", explorations);
				return json({ ...exploration, exploration });
			}
			return undefined;
		}

		if (
			seg[0] === "versionedObjectSets" ||
			(seg[0] === "bulk" && seg[1] === "versionedObjectSets") ||
			seg[0] === "versionedObjectSetsWithParent"
		) {
			if (
				seg[0] === "versionedObjectSetsWithParent" ||
				(seg[0] === "versionedObjectSets" &&
					seg.length === 1 &&
					method === "POST")
			) {
				const rid = ridOf("versioned-object-set");
				const data = await input();
				objects.set(rid, data);
				await setMap("objects", objects);
				latestVersions.set(rid, "1");
					await setMap("latestVersions", latestVersions);
				return json(rid);
			}
			if (seg[0] === "versionedObjectSets" && seg[2] === "latestVersion") {
				const rid = decodeURIComponent(seg[1]);
				if (method === "PUT") {
					const { version } = await input();
					latestVersions.set(
						rid,
						String(version ?? Number(latestVersions.get(rid) ?? 0) + 1),
					);
					await setMap("latestVersions", latestVersions);
					return json({});
				}
				return json(latestVersions.get(rid) ?? null);
			}
			if (seg[0] === "bulk" && seg[2] === "latestVersion") {
				const rids = (await body()) as string[] | { rids?: string[] };
				const list = Array.isArray(rids) ? rids : (rids?.rids ?? []);
				return json(
					Object.fromEntries(
						list.flatMap((rid) =>
							latestVersions.has(rid) ? [[rid, latestVersions.get(rid)]] : [],
						),
					),
				);
			}
			if (seg[0] === "bulk" && seg[2] === "permissionCheck") {
				const rids = (await body()) as string[] | { rids?: string[] };
				const list = Array.isArray(rids) ? rids : (rids?.rids ?? []);
				return json(Object.fromEntries(list.map((rid) => [rid, true])));
			}
			return undefined;
		}

		if (
			seg[0] === "objectSets" ||
			(seg[0] === "bulk" && seg[1] === "objectSets") ||
			rest === "/objects/load" ||
			rest === "/objectSets/resultTypes" ||
			rest === "/objectSets/entities"
		) {
			const response = await objectSetService.handle({
				...ctx,
				path: `${objectSetService.prefix}${rest}`,
			});
			if (!response?.ok) return response;
			const data = await response.json();
			if (rest === "/objectSets/objects") {
				const request = await input();
				return json({
					...data,
					objectRids: request.pageSize === 0 ? [] : data.objectRids,
					data: request.pageSize === 0 ? [] : data.data,
					nextPageToken:
						request.pageSize === 0 ? null : (data.nextPageToken ?? null),
					pageToken:
						request.pageSize === 0
							? null
							: (data.pageToken ?? data.nextPageToken ?? null),
				});
			}
			if (rest === "/objectSets/objectTypes") {
				const rids = data.objectTypeRids ?? [];
				return json({
					...data,
					objectTypeIds: objectTypes()
						.filter((type) => rids.includes(type.rid))
						.map((type) => type.id),
				});
			}
			if (rest === "/objectSets/resultTypes") {
				const request = await input();
				const types = objectSetResultTypes(request.objectSet);
				return json({
					...data,
					resultObjectTypes: {
						objectTypeRids: types.map((type) => type.rid),
						objectTypeIds: types.map((type) => type.id),
					},
				});
			}
			return json(data);
		}

		if (seg[0] === "scroll") {
			const request = await input();
			const p = await pageObjectSet(
				request.objectSet,
				request.sort ?? [],
				Math.min(Math.max(Number(request.pageSize) || 100, 1), 10000),
				seg[1] === "next" || seg[2] === "next"
					? (request.scrollToken ??
							request.pageToken ??
							request.nextPageToken ??
							null)
					: null,
				request.propertySet,
			);
			const locators = p.objects.map((object: Doc) => ({
				type: "objectRid",
				objectRid: object.objectRid ?? object.rid,
			}));
			return json({
				objects: seg[1] === "locators" ? [] : p.objects,
				locators: seg[1] === "locators" ? locators : [],
				nextPageToken: p.next,
				scrollToken: p.next,
				totalCount: p.total,
			});
		}

		if (seg[0] === "aggregate" || seg[0] === "aggregate-v2") {
			const request = await input();
			return json({
				result: await aggregateObjectSet(
					request.objectSet,
					request.aggregation,
					seg[0] === "aggregate-v2",
				),
			});
		}
		if (seg[0] === "suggest")
			return json({ suggestions: await suggestObjectSet(await input()) });
		if (rest === "/section-snapshots/snapshot/ping" && method === "GET") {
			const snapshots = await getMap<Doc>("section-snapshots");
			return json({ count: snapshots.size });
		}
		if (rest === "/section-snapshots/snapshot" && method === "POST") {
			const snapshots = await getMap<Doc>("section-snapshots");
			const sectionSnapshot = await input();
			const rid = ridOf("section-snapshot");
			const saved = { rid, sectionSnapshot, parentRid: url.searchParams.get("parentRid"), createdBy: me.id, versionMetadata: { version: 1 }, versions: [sectionSnapshot] };
			snapshots.set(rid, saved);
			await setMap("section-snapshots", snapshots);
			return json({ rid, sectionSnapshot, versionMetadata: saved.versionMetadata });
		}
		const snapshotRoute = rest.match(/^\/section-snapshots\/snapshot\/([^/]+)(?:\/([^/]+))?$/);
		if (snapshotRoute) {
			const snapshots = await getMap<Doc>("section-snapshots");
			const rid = decodeURIComponent(snapshotRoute[1]);
			const saved = snapshots.get(rid);
			if (!saved) return json({ errorCode: "NOT_FOUND", errorName: "SectionSnapshotService:SnapshotNotFound" }, { status: 404 });
			if (saved.parentRid) await assertAccess(saved.parentRid);
			if (method === "GET") {
				const requestedVersion = snapshotRoute[2];
				if (requestedVersion && !/^\d+$/.test(requestedVersion))
					return json({ errorCode: "NOT_FOUND", errorName: "SectionSnapshotService:VersionNotFound" }, 404);
				const version = requestedVersion ? Number(requestedVersion) : saved.versionMetadata.version;
				const sectionSnapshot = saved.versions[version - 1];
				return sectionSnapshot
					? json({ rid, sectionSnapshot, versionMetadata: { version } })
					: json({ errorCode: "NOT_FOUND", errorName: "SectionSnapshotService:VersionNotFound" }, { status: 404 });
			}
			if (method === "PUT" && !snapshotRoute[2]) {
				if (!mayEdit(saved)) return permissionDenied();
				saved.sectionSnapshot = await input();
				saved.versions.push(saved.sectionSnapshot);
				saved.versionMetadata = { version: saved.versions.length };
				snapshots.set(rid, saved);
				await setMap("section-snapshots", snapshots);
				return json({ rid, sectionSnapshot: saved.sectionSnapshot, versionMetadata: saved.versionMetadata });
			}
		}
		if (seg[0] === "searchTextHistory") return json({});

		return undefined;
	},
};

export default svc;
