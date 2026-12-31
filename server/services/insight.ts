import { randomUUID } from "node:crypto";
import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { readabilityFor } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { me, now, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";

type Doc = Record<string, any>;
const getMap = async <T>(key: string) => new Map<string, T>(Object.entries((await kvGet<Record<string, T>>("hubble", key)) ?? {}));
const setMap = async <T>(key: string, map: Map<string, T>) => await kvSet("hubble", key, Object.fromEntries(map));

type AnalysisTab = {
	workbookTabId: string;
	name: string;
	analysis: Record<string, unknown>;
	objectSetRid: Record<string, string>;
};
type Workbook = { analyses: AnalysisTab[]; currentVersion: number };
type WorkbookVersion = { version: number; createdAt: string; createdBy: string; workbook: Workbook };
const snapshot = (workbook: Workbook, createdAt: string, createdBy: string): WorkbookVersion => ({
	version: workbook.currentVersion,
	createdAt,
	createdBy,
	workbook: structuredClone(workbook),
});
export const getInsightWorkbook = (rid: string): Workbook | undefined => {
	const resource = resources.find(
		(r) => r.rid === rid && r.type === "insight-workbook",
	);
	if (!resource) return undefined;
	const anyResource = resource as any;
	if (
		Array.isArray(anyResource.analyses) &&
		typeof anyResource.currentVersion === "number"
	) {
		return {
			analyses: anyResource.analyses,
			currentVersion: anyResource.currentVersion,
		};
	}
	return undefined;
};

const setInsightWorkbook = (rid: string, workbook: Workbook) => {
	const resource = resources.find(
		(r) => r.rid === rid && r.type === "insight-workbook",
	);
	if (resource) {
		const anyResource = resource as any;
		anyResource.analyses = workbook.analyses;
		anyResource.currentVersion = workbook.currentVersion;
		scheduleFlush();
	}
};
const mutateLayouts = <T>(run: (layouts: Map<string, Doc>) => Promise<T>) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtext('hubble/layouts'))`;
	return run(await getMap<Doc>("layouts"));
});
const layoutScope = (objectTypeRids: unknown, interfaceTypeRids: unknown) =>
	JSON.stringify([
		(Array.isArray(objectTypeRids) ? [...objectTypeRids] : []).sort(),
		(Array.isArray(interfaceTypeRids) ? [...interfaceTypeRids] : []).sort(),
	]);
const layoutView = (layout: Doc) => ({
	...layout,
	isUserDefault: Boolean(layout.userDefaultOwners?.includes(currentUser().id)),
	isGlobalDefault: Boolean(layout.isGlobalDefault),
	layout: layout.layout ?? {},
});
const applyDefaults = (layouts: Map<string, Doc>, layout: Doc, input: Doc) => {
	const scope = layoutScope(layout.layout?.objectTypeRids, layout.layout?.interfaceTypeRids);
	const siblings = [...layouts.values()].filter((other) => other.rid !== layout.rid && layoutScope(other.layout?.objectTypeRids, other.layout?.interfaceTypeRids) === scope);
	const userId = currentUser().id;
	const owners = new Set<string>(layout.userDefaultOwners ?? []);
	if (input.shouldSetAsUserDefault === true) owners.add(userId);
	if (input.shouldSetAsUserDefault === false) owners.delete(userId);
	layout.userDefaultOwners = [...owners];
	if (input.shouldSetAsUserDefault === true)
		for (const other of siblings) other.userDefaultOwners = (other.userDefaultOwners ?? []).filter((id: string) => id !== userId);
	if (typeof input.shouldSetAsGlobalDefault === "boolean") layout.isGlobalDefault = input.shouldSetAsGlobalDefault;
	if (input.shouldSetAsGlobalDefault === true) for (const other of siblings) other.isGlobalDefault = false;
};
const prefix = "/hubble-server/api/insight";
const OWNERS = "hubble:analysis-owners";
const globalDefaultChange = (input: Doc) =>
	typeof input?.shouldSetAsGlobalDefault === "boolean" && !currentUser().isAdmin;

const service: Service = {
	name: "insight",
	prefix,
	handle: async ({ path, method, body }) => {
		const route = path.slice(prefix.length);

		if (method === "POST" && ["/analysis/create", "/analysis/get", "/analysis/update"].includes(route)) {
			const input = await body();
			if (typeof input?.versionedObjectSetRid !== "string" || !input.versionedObjectSetRid)
				return json({ errorName: "Default:InvalidArgument", errorCode: "INVALID_ARGUMENT" }, { status: 400 });
			const key = input.versionedObjectSetRid;
			const notFound = () => json({ errorName: "Insight:AnalysisNotFound", errorCode: "NOT_FOUND" }, { status: 404 });
			const owner = await kvGet<string>(OWNERS, key);
			const user = currentUser();
			if (route === "/analysis/update" && owner && owner !== user.id && !user.isAdmin) return permissionDenied();
			if (route === "/analysis/get") {
				const analysis = await kvGet<Doc>("hubble:analyses", key);
				return analysis ? json({ analysis }) : notFound();
			}
			if (!input.analysis || typeof input.analysis !== "object" || Array.isArray(input.analysis) ||
				("analysisSteps" in input.analysis && !Array.isArray(input.analysis.analysisSteps)))
				return json({ errorName: "Default:InvalidArgument", errorCode: "INVALID_ARGUMENT" }, { status: 400 });
			await migrate();
			const [stored] = route === "/analysis/create"
				? await pg`insert into kv (namespace, key, value) values ('hubble:analyses', ${key}, ${input.analysis})
					on conflict (namespace, key) do nothing returning value`
				: await pg`update kv set value = ${input.analysis}, updated_at = now()
					where namespace = 'hubble:analyses' and key = ${key} returning value`;
			if (stored && route === "/analysis/create") await kvSet(OWNERS, key, user.id);
			if (stored) return json({ analysis: stored.value });
			if (route === "/analysis/update") return notFound();
			return json({ errorName: "Default:InvalidArgument", errorCode: "INVALID_ARGUMENT" }, { status: 400 });
		}

		if (method === "POST" && route === "/layout/load-defaults") {
			const input = ((await body()) ?? {}) as Doc;
			const scope = layoutScope(input.objectTypeRids, input.interfaceTypeRids);
			const layouts = [...(await getMap<Doc>("layouts")).values()].filter((layout) => layoutScope(layout.layout?.objectTypeRids, layout.layout?.interfaceTypeRids) === scope);
			const mine = layouts.find((layout) => layout.userDefaultOwners?.includes(currentUser().id));
			const global = layouts.find((layout) => layout.isGlobalDefault);
			const chosen = mine ?? global;
			return json({
				userDefaultRid: mine?.insightLayoutRid ?? null,
				globalDefaultRid: global?.insightLayoutRid ?? null,
				layoutToUse: chosen ? layoutView(chosen) : null,
			});
		}
		if (method === "POST" && route === "/layout/create") {
			const input = (await body()) as Doc;
			if (globalDefaultChange(input)) return permissionDenied();
			const rid = `ri.hubble.main.insight-layout.${crypto.randomUUID()}`;
			const layout: Doc = {
				...input,
				rid,
				insightLayoutRid: rid,
				createdBy: currentUser().id,
				createdAt: now(),
				updatedAt: now(),
				userDefaultOwners: [],
				isGlobalDefault: false,
			};
			return mutateLayouts(async (layouts) => {
				applyDefaults(layouts, layout, input);
				layouts.set(rid, layout);
				await setMap("layouts", layouts);
				return json(layoutView(layout));
			});
		}
		if (method === "POST" && route === "/layout/load") {
			const input = (await body()) as Doc;
			const layouts = await getMap<Doc>("layouts");
			const layout = layouts.get(input.insightLayoutRid ?? input.layoutRid);
			if (!layout) return json({ errorName: "Default:NotFound" }, { status: 404 });
			return json(layoutView(layout));
		}
		if (method === "PUT" && route === "/layout/update") {
			const input = (await body()) as Doc;
			const rid = input.insightLayoutRid || input.layoutRid || input.rid;
			if (globalDefaultChange(input)) return permissionDenied();
			return mutateLayouts(async (layouts) => {
				const layout = layouts.get(rid);
				if (!layout) return json({ errorName: "Default:NotFound" }, { status: 404 });
				const user = currentUser();
				const editing = ["name", "description", "layout"].some((key) => input[key] !== undefined);
				if (editing && layout.createdBy !== user.id && !user.isAdmin) return permissionDenied();
				const fields = Object.fromEntries(["name", "description", "layout"].filter((key) => input[key] !== undefined).map((key) => [key, input[key]]));
				const updated: Doc = { ...layout, ...fields, updatedAt: now() };
				applyDefaults(layouts, updated, input);
				layouts.set(rid, updated);
				await setMap("layouts", layouts);
				return json(layoutView(updated));
			});
		}

		if (method === "POST" && route === "/workbook/create") {
			const input = await body();
			if (
				!input.name?.trim() ||
				!resources.some((resource) => resource.rid === input.parentRid)
			)
				return json({ errorName: "Default:InvalidArgument" }, { status: 400 });
			if (!Array.isArray(input.workbook?.analysisTabs))
				return json({ errorName: "Default:InvalidArgument" }, { status: 400 });
			const workbookRid = `ri.hubble.main.workbook.${randomUUID()}`;
			const now = new Date().toISOString();
			const workbookData = {
				analyses: structuredClone(input.workbook.analysisTabs),
				currentVersion: 0,
			};
			resources.push({
				rid: workbookRid,
				name: input.name.trim(),
				type: "insight-workbook",
				parent: input.parentRid,
				createdBy: me.id,
				createdAt: now,
				updatedAt: now,
				...workbookData,
				...({ workbookVersions: [snapshot(workbookData, now, me.id)] } as object),
			});
			scheduleFlush();
			return json({ workbookRid, workbook: workbookData });
		}
		const match = route.match(/^\/workbook\/([^/]+)(\/update)?$/);
		if (method === "POST" && match) {
			const workbook = getInsightWorkbook(match[1]);
			if (!workbook)
				return json({ errorName: "Default:NotFound" }, { status: 404 });
			if (!match[2]) return json({ workbook });
			const input = await body();
			if (
				input.parentWorkbookVersion !== workbook.currentVersion ||
				input.newWorkbookVersion !== workbook.currentVersion + 1
			)
				return json(
					{ errorName: "Default:Conflict" },
					{ status: 409 },
				);
			if (!Array.isArray(input.workbookTabUpdates))
				return json({ errorName: "Default:InvalidArgument" }, { status: 400 });
			const analyses = input.workbookTabUpdates.map(
				(update: {
					tabId: string;
					nameUpdate?: string;
					analysisPathUpdate?: Partial<AnalysisTab>;
				}) => {
					const previous = workbook.analyses.find(
						(tab) => tab.workbookTabId === update.tabId,
					);
					return {
						...previous,
						...update.analysisPathUpdate,
						workbookTabId: update.tabId,
						name: update.nameUpdate ?? previous?.name ?? "Path",
					};
				},
			);
			const next = { analyses, currentVersion: input.newWorkbookVersion };
			const resource = resources.find((resource) => resource.rid === match[1]) as (typeof resources)[number] & { workbookVersions?: WorkbookVersion[] };
			if (getInsightWorkbook(match[1])?.currentVersion !== workbook.currentVersion)
				return json({ errorName: "Default:Conflict" }, { status: 409 });
			const history = resource.workbookVersions ?? [snapshot(workbook, resource.updatedAt, resource.createdBy)];
			resource.updatedAt = now();
			resource.workbookVersions = [snapshot(next, resource.updatedAt, me.id), ...history];
			setInsightWorkbook(match[1], next);
			return json({ workbook: next });
		}
		
		const versionsMatch = route.match(/^\/workbook\/([^/]+)\/versions$/);
		if (method === "GET" && versionsMatch) {
			const workbook = getInsightWorkbook(versionsMatch[1]);
			if (!workbook) return json({ errorName: "Default:NotFound" }, { status: 404 });
			const resource = resources.find((resource) => resource.rid === versionsMatch[1]) as (typeof resources)[number] & { workbookVersions?: WorkbookVersion[] };
			return json({ versions: resource.workbookVersions ?? [snapshot(workbook, resource.updatedAt, resource.createdBy)], nextPageToken: null });
		}
		
		if (method === "POST" && route === "/objectSet/workbooks") {
			const input = (await body()) as Doc;
			const objectSetRids = Array.isArray(input.objectSetRids)
				? (input.objectSetRids as string[])
				: [];
			const readable = await readabilityFor();
			const workbookResources = resources.filter(
				(resource) => resource.type === "insight-workbook" && readable(resource.rid),
			);
			const matchesObjectSet = (tab: AnalysisTab, rid: string) => {
				const objectSetRid = tab?.objectSetRid as Record<string, string>;
				return (
					(objectSetRid as unknown) === rid ||
					objectSetRid?.objectSetRid === rid ||
					objectSetRid?.versionedObjectSetRid === rid
				);
			};
			const objectSetsToRelatedWorkbooks: Record<string, Doc> = {};
			for (const rid of objectSetRids) {
				const match = workbookResources.find((resource) =>
					((resource as any).analyses as AnalysisTab[] | undefined)?.some(
						(tab) => matchesObjectSet(tab, rid),
					),
				);
				if (match)
					objectSetsToRelatedWorkbooks[rid] = {
						primaryWorkbookRid: match.rid,
						creatorUser: (match as any).createdBy ?? me.id,
					};
			}
			return json({ objectSetsToRelatedWorkbooks });
		}

		const publishMatch = route.match(/^\/workbook\/([^/]+)\/publish$/);
		if (method === "POST" && publishMatch) {
			const workbook = getInsightWorkbook(publishMatch[1]);
			if (!workbook) return json({ errorName: "Default:NotFound" }, { status: 404 });
			return json({ publishedVersion: workbook.currentVersion, workbook });
		}
		
		return undefined;
	},
};

export default service;
