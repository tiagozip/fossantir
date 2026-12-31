import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { listGroups, listUsers } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { markingsHeldBy, markingsOf } from "../lib/markings-enforce";
import { isAdminCaller, listOrganizations, organizationsOf } from "../lib/access";
import { byRid, flush, org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Permissions = Record<string, string[]>;
type StoredMarking = {
	id: string;
	categoryId: string;
	displayName: string;
	description: string;
	createdAt: string;
	createdBy: string;
	isDeleted: boolean;
	permissions: Permissions;
	access: string[];
};
type StoredCategory = {
	id: string;
	displayName: string;
	description: string;
	categoryType: string;
	isPublic: boolean;
	organizationRids: string[];
	createdAt: string;
	createdBy: string;
	isDeleted: boolean;
	permissions: Permissions;
	protected?: boolean;
};
type State = { categories: StoredCategory[]; markings: StoredMarking[] };

const NS = "multipass-markings";
const load = async () => (await kvGet<State>(NS, "state")) ?? { categories: [], markings: [] };
const save = (state: State) => kvSet(NS, "state", state);

const error = (status: number, errorName: string) =>
	json(
		{
			errorCode: status === 403 ? "PERMISSION_DENIED" : status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status },
	);

const principalTypes = async () => {
	const groups = new Set((await listGroups()).map((g) => g.id));
	return (id: string) => ({ principalId: id, principalType: groups.has(id) ? "GROUP" : "USER" });
};

const resolvePermissions = async (permissions: Permissions) => {
	const typed = await principalTypes();
	return Object.fromEntries(Object.entries(permissions).map(([role, ids]) => [role, ids.map(typed)]));
};

const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

const patchPermissions = (permissions: Permissions, add: unknown, remove: unknown) => {
	const next: Permissions = { ...permissions };
	for (const [role, list] of Object.entries((add ?? {}) as Record<string, unknown>))
		next[role] = [...new Set([...(next[role] ?? []), ...ids(list)])];
	for (const [role, list] of Object.entries((remove ?? {}) as Record<string, unknown>)) {
		const drop = new Set(ids(list));
		next[role] = (next[role] ?? []).filter((id) => !drop.has(id));
	}
	return next;
};

const markingView = (m: StoredMarking) => ({
	id: m.id,
	categoryId: m.categoryId,
	displayName: m.displayName,
	description: m.description,
	deprecated: false,
	createdAt: m.createdAt,
	createdBy: m.createdBy,
	isDeleted: m.isDeleted,
});

const categoryView = (c: StoredCategory, markings: StoredMarking[], includeDeleted = false) => ({
	id: c.id,
	displayName: c.displayName,
	description: c.description,
	categoryType: c.categoryType,
	markingType: "MANDATORY",
	createdAt: c.createdAt,
	createdBy: c.createdBy,
	isDeleted: c.isDeleted,
	markings: markings.filter((m) => m.categoryId === c.id && (includeDeleted || !m.isDeleted)).map(markingView),
	protected: c.protected ?? false,
});

const categoryWithPermissions = async (c: StoredCategory, markings: StoredMarking[]) => ({
	category: categoryView(c, markings),
	categoryPermissionInfo: {
		isPublic: c.isPublic,
		organizationRids: c.organizationRids,
		permissions: await resolvePermissions(c.permissions),
	},
});

const markingWithPermissions = async (m: StoredMarking) => ({
	marking: markingView(m),
	markingPermissionInfo: { permissions: await resolvePermissions(m.permissions) },
});

const organizationMarkingId = org.rid.split(".").pop() as string;

const principalsOfCaller = async () => {
	const { id } = currentUser();
	return new Set([id, ...(await listGroups()).filter((group) => group.members.includes(id)).map((group) => group.id)]);
};

const visibleState = async (state: State): Promise<State> => {
	if (currentUser().isAdmin) return state;
	const principals = await principalsOfCaller();
	const granted = (permissions: Permissions) => Object.values(permissions).some((holders) => holders.some((id) => principals.has(id)));
	const mine = organizationsOf(currentUser().id);
	const organizations = new Set(mine.length ? mine : [org.rid]);
	const related = new Set(state.markings.filter((marking) => marking.access.some((id) => principals.has(id)) || granted(marking.permissions)).map((marking) => marking.categoryId));
	const categories = state.categories.filter((category) =>
		category.isPublic || related.has(category.id) || granted(category.permissions) || category.organizationRids.some((rid) => organizations.has(rid)));
	const shown = new Set(categories.map((category) => category.id));
	return { categories, markings: state.markings.filter((marking) => shown.has(marking.categoryId)) };
};

const accessFor = async (markings: StoredMarking[], requested: string[]) => {
	const typed = await principalTypes();
	return {
		principalIdsByMarkingId: Object.fromEntries(
			requested.flatMap((id) => {
				const m = markings.find((x) => x.id === id);
				return m ? [[id, m.access.map(typed)]] : [];
			}),
		),
	};
};

const handleStore = async (ctx: Ctx, rest: string) => {
	const method = ctx.method;
	if ((rest === "/categories/v2" || rest === "/categories") && method === "POST") {
		if (!currentUser().isAdmin) return error(403, "Default:PermissionDenied");
		const request = await ctx.body();
		const displayName = typeof request?.displayName === "string" ? request.displayName.trim() : "";
		if (!displayName) return error(400, "Default:InvalidArgument");
		const state = await load();
		if (state.categories.some((c) => !c.isDeleted && c.displayName === displayName))
			return error(400, "Default:InvalidArgument");
		const category: StoredCategory = {
			id: crypto.randomUUID(),
			displayName,
			description: typeof request.description === "string" ? request.description : "",
			categoryType: request.categoryType === "DISJUNCTIVE" ? "DISJUNCTIVE" : "CONJUNCTIVE",
			isPublic: request.permissionRequest?.isPublic !== false,
			organizationRids: ids(request.permissionRequest?.organizationRids),
			createdAt: new Date().toISOString(),
			createdBy: currentUser().id,
			isDeleted: false,
			permissions: patchPermissions({}, request.permissionRequest?.permissions, {}),
		};
		state.categories.push(category);
		await save(state);
		return json(await categoryWithPermissions(category, []));
	}
	const categoryPath = rest.match(/^\/categories\/([^/]+)(\/markings(?:\/v2)?|\/undelete|\/protected)?$/);
	if (categoryPath && categoryPath[1] !== "v2") {
		const state = await load();
		const category = (await visibleState(state)).categories.find((c) => c.id === decodeURIComponent(categoryPath[1]));
		if (!category) return error(404, "MandatoryControlsService:CategoryNotFound");
		const suffix = categoryPath[2];
		if (!suffix && method === "GET") return json(await categoryWithPermissions(category, state.markings));
		if (!currentUser().isAdmin) return error(403, "Default:PermissionDenied");
		if (!suffix && method === "PUT") {
			const request = await ctx.body();
			if (typeof request?.displayName === "string" && request.displayName.trim())
				category.displayName = request.displayName.trim();
			if (typeof request?.description === "string") category.description = request.description;
			const drop = new Set(ids(request?.organizationRidsToRemove));
			category.organizationRids = [
				...new Set([...category.organizationRids.filter((rid) => !drop.has(rid)), ...ids(request?.organizationRidsToAdd)]),
			];
			category.permissions = patchPermissions(category.permissions, request?.permissionsToAdd, request?.permissionsToRemove);
			await save(state);
			return json(await categoryWithPermissions(category, state.markings));
		}
		if (!suffix && method === "DELETE") {
			category.isDeleted = true;
			await save(state);
			return new Response(null, { status: 204 });
		}
		if (suffix === "/undelete" && method === "POST") {
			category.isDeleted = false;
			await save(state);
			return new Response(null, { status: 204 });
		}
		if (suffix === "/protected" && method === "PUT") {
			const request = await ctx.body();
			const value = request?.protected ?? request?.isProtected ?? request;
			if (typeof value !== "boolean") return error(400, "Default:InvalidArgument");
			category.protected = value;
			await save(state);
			return json(await categoryWithPermissions(category, state.markings));
		}
		if ((suffix === "/markings/v2" || suffix === "/markings") && method === "POST") {
			const request = await ctx.body();
			const displayName = typeof request?.displayName === "string" ? request.displayName.trim() : "";
			if (!displayName) return error(400, "Default:InvalidArgument");
			if (state.markings.some((m) => m.categoryId === category.id && !m.isDeleted && m.displayName === displayName))
				return error(400, "Default:InvalidArgument");
			const marking: StoredMarking = {
				id: crypto.randomUUID(),
				categoryId: category.id,
				displayName,
				description: typeof request.description === "string" ? request.description : "",
				createdAt: new Date().toISOString(),
				createdBy: currentUser().id,
				isDeleted: false,
				permissions: patchPermissions({}, request.permissionRequest?.permissions, {}),
				access: ids(request.principalIdsToGrant),
			};
			state.markings.push(marking);
			await save(state);
			return json(await markingWithPermissions(marking));
		}
		return undefined;
	}
	const markingPath = rest.match(/^\/markings\/([^/]+)(\/undelete)?$/);
	if (markingPath && markingPath[1] !== "ids") {
		const state = await load();
		const marking = (await visibleState(state)).markings.find((m) => m.id === decodeURIComponent(markingPath[1]));
		if (!marking) return decodeURIComponent(markingPath[1]) === org.rid.split(".").pop() ? undefined : error(404, "MandatoryControlsService:MarkingNotFound");
		if (!markingPath[2] && method === "GET") return json(await markingWithPermissions(marking));
		if (!currentUser().isAdmin) return error(403, "Default:PermissionDenied");
		if (!markingPath[2] && method === "PUT") {
			const request = await ctx.body();
			if (typeof request?.displayName === "string" && request.displayName.trim())
				marking.displayName = request.displayName.trim();
			if (typeof request?.description === "string") marking.description = request.description;
			marking.permissions = patchPermissions(marking.permissions, request?.permissionsToAdd, request?.permissionsToRemove);
			await save(state);
			return json(await markingWithPermissions(marking));
		}
		if (!markingPath[2] && method === "DELETE") {
			marking.isDeleted = true;
			await save(state);
			return new Response(null, { status: 204 });
		}
		if (markingPath[2] && method === "POST") {
			marking.isDeleted = false;
			await save(state);
			return new Response(null, { status: 204 });
		}
		return undefined;
	}
	if ((rest === "/access" || rest === "/access/all") && method === "POST") {
		const request = await ctx.body();
		return json(await accessFor((await visibleState(await load())).markings, ids(request?.markingIds)));
	}
	if (rest === "/access/update" && method === "POST") {
		if (!currentUser().isAdmin) return error(403, "Default:PermissionDenied");
		const updates = await ctx.body();
		const state = await load();
		for (const update of Array.isArray(updates) ? updates : []) {
			if (update?.markingId === org.rid.split(".").pop()) continue;
			const marking = state.markings.find((m) => m.id === update?.markingId);
			if (!marking) return error(404, "Default:NotFound");
			const revoke = new Set(ids(update.principalIdsToRevoke));
			marking.access = [...new Set([...marking.access.filter((id) => !revoke.has(id)), ...ids(update.principalIdsToGrant)])];
		}
		await save(state);
		return new Response(null, { status: 204 });
	}
	return undefined;
};

const writesCatalog = (method: string, path: string) => {
	if (method === "POST") {
		return /^\/(?:categories(?:\/v2|\/[^/]+\/(?:markings(?:\/v2)?|undelete))?|markings\/[^/]+\/undelete|access\/update)$/.test(path);
	}
	if (method !== "PUT" && method !== "DELETE") return false;
	return /^\/(?:categories\/[^/]+(?:\/protected)?|markings\/(?!ids$)[^/]+)$/.test(path);
};

const handle = async (ctx: Ctx) => {
	const rest = ctx.path.slice("/multipass/api/authz/markings".length);
	if (writesCatalog(ctx.method, rest)) {
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`${NS}/state`}))`;
			return handleStore(ctx, rest);
		});
	}
	const stored = await handleStore(ctx, rest);
	if (stored) return stored;
	if (rest === "/access/principals" && ctx.method === "POST") {
		const request = await ctx.body();
		const principalIds = ids(request?.principalIds);
		const members = new Set((ids(request?.markingTypes).includes("MANDATORY") ? await listUsers() : []).filter((user) => user.status === "active" && !organizationsOf(user.id).length).map((user) => user.id));
		const shown = new Set((await visibleState(await load())).markings.map((marking) => marking.id));
		const entries = await Promise.all(
			principalIds.map(async (id) => {
				const all = await markingsHeldBy(id);
				const held = all.filter((marking) => shown.has(marking.id));
				const member = members.has(id);
				return [
					id,
					{
						categoryIds: [...(member ? ["Organization"] : []), ...new Set(held.map((m) => m.categoryId))],
						markingIds: [...(member ? [organizationMarkingId] : []), ...held.map((m) => m.id)],
						hasHiddenMarkingIds: held.length < all.length,
					},
				] as const;
			}),
		);
		return json({ categoryAndMarkingIds: Object.fromEntries(entries) });
	}
	const markingPath = rest.match(/^\/markings\/([^/]+)$/);
	if (markingPath && ctx.method === "GET") {
		const markingId = decodeURIComponent(markingPath[1]);
		if (markingId !== org.rid.split(".").pop()) return undefined;
		const holders = (await listUsers())
			.filter((u) => u.isAdmin && u.status === "active")
			.map((u) => ({ principalId: u.id, principalType: "USER" }));
		return json({
			marking: {
				id: markingId,
				name: org.name,
				description: "",
				categoryId: markingId,
				organizationRid: org.rid,
			},
			markingPermissionInfo: {
				permissions: { DECLASSIFY: holders, USE: holders },
			},
		});
	}
	if (rest === "/usable" || rest === "/usable/") {
		const request = ctx.method === "PUT" ? await ctx.body() : {};
		const types = ids(request?.markingTypes);
		const mandatory = !types.length || types.includes("MANDATORY");
		const markingId = organizationMarkingId;
		const state = await visibleState(await load());
		const storedCategories = mandatory ? state.categories.filter((c) => request?.includeDeleted || !c.isDeleted).map((c) => categoryView(c, state.markings, request?.includeDeleted === true)) : [];
		const storedMarkingIds = storedCategories.flatMap((c) => c.markings.map((m) => m.id));
		const listed = new Set(storedMarkingIds);
		const held = (await markingsHeldBy(currentUser().id)).map((m) => m.id).filter((id) => listed.has(id));
		const principals = await principalsOfCaller();
		const permitted = (role: string) => currentUser().isAdmin
			? storedMarkingIds
			: state.markings.filter((m) => listed.has(m.id) && m.permissions[role]?.some((id) => principals.has(id))).map((m) => m.id);
		return json({
			categories: [
				...(mandatory ? [{
					id: "Organization",
					displayName: "Organization",
					description: "",
					categoryType: "DISJUNCTIVE",
					markingType: "MANDATORY",
					markings: [
						{
							id: markingId,
							displayName: org.name,
							description: "",
							deprecated: false,
							organizationRid: org.rid,
						},
					],
				}] : []),
				...storedCategories,
			],
			markingsUserCanDeclassify: permitted("DECLASSIFY"),
			markingsUserCanUse: [markingId, ...permitted("USE")],
			userMarkings: [markingId, ...held],
		});
	}
	if ((rest === "/categories" || rest === "/categories/") && ctx.method === "GET") {
		const state = await visibleState(await load());
		return json({
			categories: state.categories.filter((c) => !c.isDeleted).map((c) => categoryView(c, state.markings)),
			nextPageToken: null,
		});
	}
	if (rest === "/markings" && ctx.method === "POST") {
		const request = await ctx.body();
		const requested = new Set(ids(request?.markingIds ?? request));
		const state = await visibleState(await load());
		const selected = state.markings.filter((m) => requested.has(m.id) && !m.isDeleted);
		return json({
			categories: state.categories.filter((c) => !c.isDeleted && selected.some((m) => m.categoryId === c.id)).map((c) => categoryView(c, selected)),
			markings: Object.fromEntries(selected.map((m) => [m.id, markingView(m)])),
		});
	}
	if (rest === "/markings/ids" && ctx.method === "PUT") {
		const request = await ctx.body();
		const entries = await activeMarkings();
		const names = ids(request?.globalIds ?? request?.ids ?? request);
		const matching = Object.fromEntries(names.flatMap((name) => {
			const marking = entries.find((m) => m.id === name || `${m.categoryId}:${m.displayName}` === name);
			return marking ? [[name, marking.id]] : [];
		}));
		return json({ markingIdsByGlobalId: matching, markingIdsByGlobalIds: matching });
	}
	if (rest === "/access/organization-members" && ctx.method === "POST") {
		const request = await ctx.body();
		const users = (await listUsers()).filter((u) => u.status === "active" && !organizationsOf(u.id).length).map((u) => u.id);
		const mine = organizationsOf(currentUser().id);
		const organizations = new Set(mine.length ? mine : [org.rid]);
		return json({ members: Object.fromEntries(ids(request?.organizationRids ?? request).flatMap((rid) => {
			const found = listOrganizations().find((o) => o.rid === rid);
			return found && (isAdminCaller() || organizations.has(rid)) ? [[rid, rid === org.rid ? users : found.members]] : [];
		})) });
	}
	if (rest === "/service-marking" && ctx.method === "POST") {
		const request = await ctx.body();
		const id = request?.markingId ?? request?.id;
		const marking = (await activeMarkings()).find((m) => m.id === id);
		return marking ? json(await markingWithPermissions(marking)) : error(404, "MandatoryControlsService:MarkingNotFound");
	}
	if (rest === "/markings" && ctx.method === "GET") {
		const pageSize = Math.max(1, Math.min(500, Math.trunc(Number(ctx.url.searchParams.get("pageSize"))) || 100));
		const offset = Math.max(0, Math.trunc(Number(ctx.url.searchParams.get("pageToken"))) || 0);
		const types = ctx.url.searchParams.getAll("markingTypes");
		const visible = !types.length || types.includes("MANDATORY") ? await activeMarkings() : [];
		return json({ markings: visible.slice(offset, offset + pageSize).map(markingView), nextPageToken: offset + pageSize < visible.length ? String(offset + pageSize) : null });
	}
	if ((rest === "/resources" || rest === "/resources/summaries" || rest === "/resources/summaries/changes") && ctx.method === "POST") {
		const request = await ctx.body();
		const resources = ids(request?.resources ?? request?.resourceRids ?? request);
		const stored = await visibleState(await load());
		const categories = (ids(request?.types).length && !ids(request.types).includes("MANDATORY"))
			? []
			: stored.categories.filter((category) => !category.isDeleted).map((category) => categoryView(category, stored.markings));
		const conjunctive = new Set(categories.filter((category) => category.categoryType !== "DISJUNCTIVE").flatMap((category) => category.markings.map((marking) => marking.id)));
		const disjunctive = categories.filter((category) => category.categoryType === "DISJUNCTIVE").map((category) => category.markings.map((marking) => marking.id));
		const active = new Set([...conjunctive, ...disjunctive.flat()]);
		const applied = (rid: string) => {
			const change = rest.endsWith("/changes") ? request?.changes?.[rid] : undefined;
			const removed = new Set(ids(change?.markingIdsToRemove));
			return new Set([...markingsOf(rid), ...ids(change?.markingIdsToAdd)].filter((id) => !removed.has(id) && active.has(id)));
		};
		if (rest === "/resources") {
			const markingsByResource = Object.fromEntries(resources.map((rid) => [rid, [...applied(rid)]]));
			return json({ markingsByResource, resourceMarkings: markingsByResource });
		}
		const markingsSummaries = Object.fromEntries(resources.map((rid) => {
			const markings = applied(rid);
			return [rid, {
				conjunctive: [...markings].filter((id) => conjunctive.has(id)),
				disjunctive: disjunctive.map((group) => group.filter((id) => markings.has(id))).filter((group) => group.length > 0),
			}];
		}));
		return json({ categories, markingsSummaries });
	}
	if (rest === "/resources" || rest === "/resources/summaries") return json({});
	return undefined;
};

export const cbacUserMarkings = async (id: string) => (await markingsHeldBy(id)).map((marking) => marking.id);
const activeMarkings = async () => {
	const state = await visibleState(await load());
	const categories = new Set(state.categories.filter((category) => !category.isDeleted).map((category) => category.id));
	return state.markings.filter((marking) => !marking.isDeleted && categories.has(marking.categoryId));
};

export const cbacBanner = {
	name: "cbac-banner",
	prefix: "/multipass/api/cbac/banner",
	async handle(ctx: Ctx) {
		const rest = ctx.path.slice(this.prefix.length);
		const user = /^\/user(?:\/([^/]+))?$/.exec(rest);
		if (!(ctx.method === "GET" && user) && !(ctx.method === "POST" && ["/markings", "/resources", "/resources/all"].includes(rest))) return undefined;
		const catalog = new Map((await activeMarkings()).map((marking) => [marking.id, marking.displayName]));
		catalog.set(org.rid.split(".").pop() ?? org.rid, org.name);
		const render = (input: string[]) => {
			const markings = [...new Set(input)].filter((id) => catalog.has(id));
			const names = markings.map((id) => catalog.get(id) ?? id).sort();
			const displayType = ctx.url.searchParams.get("displayType");
			return {
				markings,
				classificationString: names.join(displayType === "PORTION_MARKING" ? "/" : " // ") || "UNMARKED",
				backgroundColors: [markings.length ? "#315a86" : "#eeeeee"],
				textColor: markings.length ? "#ffffff" : "#222222",
			};
		};
		if (user) {
			const caller = currentUser();
			const id = user[1] ? decodeURIComponent(user[1]) : caller.id;
			if (id !== caller.id && !caller.isAdmin) return error(403, "Default:PermissionDenied");
			return json(render(await cbacUserMarkings(id)));
		}
		const request = await ctx.body();
		if (rest === "/markings") return json(render(ids(request)));
		if (rest === "/resources") return json(render(ids(request).flatMap(markingsOf)));
		return json({ banners: Object.fromEntries(Object.entries(request?.bannerRequests ?? {}).map(([key, rids]) => [key, render(ids(rids).flatMap(markingsOf))])) });
	},
} satisfies Service;

export const cbacMarking = {
	name: "cbac-marking",
	prefix: "/multipass/api/cbac/markings",
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET") return undefined;
		const path = ctx.path.slice(this.prefix.length);
		const resource = /^\/resources\/([^/]+)$/.exec(path);
		if (!resource && path !== "/users/markings") return undefined;
		const active = new Set((await activeMarkings()).map((m) => m.id));
		const selected = resource ? markingsOf(decodeURIComponent(resource[1])) : await cbacUserMarkings(currentUser().id);
		return json(selected.filter((id) => active.has(id)));
	},
} satisfies Service;

export const cbacConfig = {
	name: "cbac-config",
	prefix: "/multipass/api/cbac/config",
	async handle(ctx: Ctx) {
		if (ctx.method !== "GET" || ctx.path !== `${this.prefix}/ui`) return undefined;
		const state = await load();
		return json({ config: { selector: { notices: state.categories.filter((c) => !c.isDeleted && c.isPublic && c.description).map((c) => c.description) } } });
	},
} satisfies Service;

export const cbacMutation = {
	name: "cbac-mutation",
	prefix: "/multipass/api/cbac/edit",
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(this.prefix.length);
		const categories = path.startsWith("/categoryDisplayInformation");
		const display = ["/categoryDisplayInformation", "/categoryDisplayInformationForUser", "/markingDisplayInformation", "/markingDisplayInformationForUser"].includes(path);
		const set = /^\/setClassification\/([^/]+)$/.exec(path);
		if (!(ctx.method === "GET" && display) && !(ctx.method === "POST" && (set || ["/canonicalise", "/combine", "/condense", "/parse", "/restrictions"].includes(path)))) return undefined;
		const state = await load();
		const activeCategories = state.categories.filter((c) => !c.isDeleted);
		const active = state.markings.filter((m) => !m.isDeleted && activeCategories.some((c) => c.id === m.categoryId));
		const known = new Set(active.map((m) => m.id));
		const canonical = (values: string[]) => [...new Set(values)].filter((id) => known.has(id)).sort();
		if (display) {
			const held = path.endsWith("ForUser") ? new Set(await cbacUserMarkings(currentUser().id)) : undefined;
			const visible = active.filter((m) => !held || held.has(m.id));
			return json(categories ? activeCategories.filter((c) => !held || visible.some((m) => m.categoryId === c.id)).map((c) => categoryView(c, visible)) : visible.map(markingView));
		}
		const request = await ctx.body();
		const selected = ids(Array.isArray(request) ? request : request?.cbacMarkingIds ?? request?.markingIds);
		if (set) {
			if (!currentUser().isAdmin) return json("INSUFFICIENT_PERMISSIONS");
			const resource = byRid(decodeURIComponent(set[1]));
			if (!resource) return error(404, "Cbac:ResourceNotFound");
			if (!Array.isArray(request) || selected.length !== request.length || selected.some((id) => !known.has(id))) return error(400, "Cbac:InvalidMarkings");
			resource.markings = [...(resource.markings ?? []).filter((id) => !known.has(id)), ...canonical(selected)];
			await flush();
			return json("SUCCESSFUL");
		}
		if (path === "/restrictions") return json({ disallowedMarkings: [...new Set(selected.filter((id) => !known.has(id)))], impliedMarkings: [] });
		if (path === "/parse") {
			const result = new Map<string, string[]>();
			const errors = new Map<string, string>();
			for (const text of ids(request?.classificationStrings)) {
				const values = text.trim().toUpperCase() === "UNMARKED" ? [] : text.split(/\s*\/\/?\s*/);
				const matches = values.map((name) => active.filter((m) => m.displayName.toUpperCase() === name.trim().toUpperCase()));
				if (matches.some((found) => found.length !== 1)) errors.set(text, "Unknown or ambiguous classification marking");
				else result.set(text, canonical(matches.map(([m]) => m.id)));
			}
			return json({ result: Object.fromEntries(result), errors: Object.fromEntries(errors) });
		}
		if (path === "/combine") {
			const groups = Array.isArray(request) ? request : request?.markingSets;
			return json(canonical([...selected, ...(Array.isArray(groups) ? groups.flatMap(ids) : [])]));
		}
		return json(canonical(selected));
	},
} satisfies Service;

export default {
	name: "markings",
	prefix: "/multipass/api/authz/markings",
	handle,
} satisfies Service;
