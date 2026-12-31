import { kvGet, kvWriter, pg } from "../db";
import { assertAccess } from "../lib/access";
import { avatarUrl, removeAvatar, saveAvatar, serveAvatar } from "../lib/avatars";
import { checkRateLimit } from "../lib/rate-limit";
import { currentUser } from "../lib/current-user";
import {
	byRid,
	me,
	org,
	type Principal,
	principals,
	resources,
} from "../lib/store";
import { json, type Service } from "../router";
import { allObjectTypes } from "./ontology-metadata";

const profileFields = [
	"givenName",
	"familyName",
	"primaryEmail",
	"bio",
	"jobTitle",
	"department",
	"location",
	"imageUrl",
] as const;
type ProfileFields = Partial<Record<(typeof profileFields)[number], string | null>>;
const savedProfiles: Record<string, ProfileFields> = (await kvGet<Record<string, ProfileFields>>("people", "profiles")) ?? {};
const saveProfiles = kvWriter("people", "profiles", () => savedProfiles);
const dataImage = (value: unknown) => {
	const match = typeof value === "string" ? /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=]+)$/i.exec(value) : null;
	return match ? Uint8Array.from(Buffer.from(match[1], "base64")) : undefined;
};
for (const [userId, profile] of Object.entries(savedProfiles)) {
	const bytes = dataImage(profile.imageUrl);
	if (!profile.imageUrl?.startsWith("data:")) continue;
	if (bytes) await saveAvatar(userId, bytes).catch(() => undefined);
	profile.imageUrl = null;
	await saveProfiles();
}

export const viewedResources = new Map<string, string>(Object.entries((await kvGet<Record<string, string>>("people", "viewedResources")) ?? {}));
const saveViewedResources = kvWriter("people", "viewedResources", () => Object.fromEntries(viewedResources));
const viewCounts = new Map<string, number>(Object.entries((await kvGet<Record<string, number>>("people", "viewCounts")) ?? {}));
const saveViewCounts = kvWriter("people", "viewCounts", () => Object.fromEntries(viewCounts));

export const favoritesByUser = new Map<string, string[]>(Object.entries((await kvGet<Record<string, string[]>>("people", "favoritesByUser")) ?? {}));
const saveFavoritesByUser = kvWriter("people", "favoritesByUser", () => Object.fromEntries(favoritesByUser));

export const favoriteRids = (userId = me.id) => {
	const existing = favoritesByUser.get(userId);
	if (existing) return existing;
	const seeded =
		userId === me.id
			? resources
					.filter(
						(resource) =>
							resource.type === "dataset" ||
							resource.type === "compass-project",
					)
					.map((resource) => resource.rid)
			: [];
	favoritesByUser.set(userId, seeded);
	saveFavoritesByUser();
	return seeded;
};

const realm = "fossantir";

const toProfile = (p: Principal, profileFieldsById = savedProfiles) => {
	const [givenName = p.displayName, ...rest] = p.displayName.split(" ");
	return {
		id: p.id,
		userId: p.id,
		username: p.username,
		realm,
		givenName,
		familyName: rest.join(" "),
		displayName: p.displayName,
		email: p.email,
		primaryEmail: p.email,
		type: p.type,
		organization: org.rid,
		imageUrl: avatarUrl(p.id),
		...profileFieldsById[p.id],
	};
};

const principalById = (id: string) => principals.find((p) => p.id === id) ?? (id === me.id ? me : undefined);

const profileOf = (id: string) => {
	const principal = principalById(id === "current" ? me.id : id);
	return principal ? toProfile(principal) : undefined;
};

const idsFrom = (raw: unknown): string[] => {
	const list = Array.isArray(raw)
		? raw
		: (raw as { userIds?: unknown } | null)?.userIds;
	return Array.isArray(list)
		? list.filter((id): id is string => typeof id === "string")
		: [];
};

const profilesMap = (ids: string[]) =>
	Object.fromEntries(
		ids.flatMap((id) => {
			const profile = profileOf(id);
			return profile ? [[id, profile]] : [];
		}),
	);

const resourceKindOf = (rid: string) => {
	const [, resourceService, , resourceType] = rid.split(".");
	return { resourceService, resourceType };
};

type ResourceKind = { resourceService: string; resourceType: string };
type ResourceKindLiteral = {
	type: string;
	variable?: Partial<ResourceKind> & { type?: string };
	negation?: { variable: Partial<ResourceKind> & { type?: string } };
};

const matchesResourceKind = (rid: string, kind: ResourceKind) => {
	const actual = resourceKindOf(rid);
	return (
		actual.resourceService === kind.resourceService &&
		actual.resourceType === kind.resourceType
	);
};

const literalMatches = (rid: string, literal: ResourceKindLiteral) => {
	const variable =
		literal.type === "negation" ? literal.negation?.variable : literal.variable;
	const actual = resourceKindOf(rid);
	const matches =
		variable?.type === "resourceService"
			? variable.resourceService === actual.resourceService
			: variable?.type === "resourceType"
				? variable.resourceType === actual.resourceType
				: variable?.resourceService === actual.resourceService &&
					variable?.resourceType === actual.resourceType;
	return literal.type === "negation" ? !matches : matches;
};

const matchesResourceKindFormula = (rid: string, formula: unknown) => {
	const clauses = (formula as { clauses?: unknown } | null)?.clauses;
	if (!Array.isArray(clauses)) return true;
	const positiveClauses = clauses.filter((clause) =>
		Array.isArray(clause?.literals)
			? clause.literals.some(
					(literal: ResourceKindLiteral) => literal.type !== "negation",
				)
			: false,
	);
	const negativeClauses = clauses.filter(
		(clause) =>
			Array.isArray(clause?.literals) &&
			clause.literals.every(
				(literal: ResourceKindLiteral) => literal.type === "negation",
			),
	);
	return (
		(!positiveClauses.length ||
			positiveClauses.some((clause) =>
				clause.literals.some((literal: ResourceKindLiteral) =>
					literalMatches(rid, literal),
				),
			)) &&
		negativeClauses.every((clause) =>
			clause.literals.some((literal: ResourceKindLiteral) =>
				literalMatches(rid, literal),
			),
		)
	);
};

const isKnown = (rid: unknown) =>
	typeof rid === "string" &&
	(!!byRid(rid) ||
		(rid.startsWith("ri.ontology.main.object-type.") && allObjectTypes().some((type) => type.rid === rid)));

const resourceAllowed = (rid: string, request: Record<string, unknown>) => {
	if (!isKnown(rid)) return false;
	if (
		Array.isArray(request.resourceKinds) &&
		request.resourceKinds.length > 0 &&
		!request.resourceKinds.some((kind) =>
			matchesResourceKind(rid, kind as ResourceKind),
		)
	)
		return false;
	if (
		Array.isArray(request.excludedResourceKinds) &&
		request.excludedResourceKinds.some((kind) =>
			matchesResourceKind(rid, kind as ResourceKind),
		)
	)
		return false;
	return matchesResourceKindFormula(rid, request.resourceKindFormula);
};

const requestedResourceRids = (request: Record<string, unknown>) => {
	if (Array.isArray(request.resourceRids))
		return request.resourceRids.filter(
			(resourceRid): resourceRid is string => typeof resourceRid === "string",
		);
	if (Array.isArray(request.resources))
		return request.resources.flatMap((resource) => {
			if (typeof resource === "string") return [resource];
			const rid = (resource as { resourceRid?: unknown } | null)?.resourceRid;
			return typeof rid === "string" ? [rid] : [];
		});
	return [];
};

const notFound = (id: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { userId: id },
		},
		{ status: 404 },
	);

const svc: Service = {
	name: "people",
	prefix: "/people/api",
	handle: async ({ req, path, method, body: readBody }) => {
		const rest = path.slice("/people/api".length);
		let requestBody: Awaited<ReturnType<typeof readBody>>;
		const body = async () => {
			requestBody ??= await readBody();
			return requestBody;
		};
		if (method === "POST" && rest.startsWith("/personal/") && rest.includes("favorite")) {
			const request = await body();
			if (request?.userId != null && request.userId !== currentUser().id && !currentUser().isAdmin)
				return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		}

		if (method === "POST" && rest === "/eventsink/create-events") {
			const request = await body();
			const events = Array.isArray(request?.createEventRequests)
				? request.createEventRequests
				: [];
			for (const event of events) {
				const view = event?.viewEvent;
				if (
					event?.type !== "viewEvent" ||
					view?.userId !== currentUser().id ||
					typeof view?.resourceRid !== "string" ||
					!byRid(view.resourceRid)
				)
					continue;
				await assertAccess(view.resourceRid);
				await pg`insert into people_resource_views (resource_rid, user_id) values (${view.resourceRid}, ${view.userId})`;
				if (view.userId === me.id) {
					viewedResources.set(view.resourceRid, new Date().toISOString());
					viewCounts.set(view.resourceRid, (viewCounts.get(view.resourceRid) ?? 0) + 1);
					saveViewedResources();
					saveViewCounts();
				}
			}
			return new Response(null, { status: 204 });
		}

		if (method === "POST") {
			const historyEndpoints = ["/personal/get-recently-viewed-resources", "/personal/get-last-viewed-timestamps", "/personal/get-resource-view-counts", "/personal/get-resource-kind-view-counts"];
			const history = historyEndpoints.includes(rest)
				? await pg`select resource_rid, count(*)::int as views, max(viewed_at) as latest from people_resource_views where user_id = ${currentUser().id} group by resource_rid`
				: [];
			const viewsOf = new Map<string, number>(history.map((row) => [row.resource_rid, row.views]));
			const viewedResources = new Map<string, string>(history.map((row) => [row.resource_rid, new Date(row.latest).toISOString()]));
			if (rest === "/profile/get-popular-resources" || rest === "/profile/get-recent-resources") {
				const request = (await body()) as Record<string, unknown> | null;
				const userId = String(request?.userId ?? me.id);
				const rows = await pg`
					select resource_rid, count(*)::int as views, max(viewed_at) as latest
					from people_resource_views where user_id = ${userId}
					group by resource_rid
				` as { resource_rid: string; views: number; latest: Date }[];
				const entries = rows.filter((row) => resourceAllowed(row.resource_rid, request ?? {}));
				entries.sort((a, b) => rest.endsWith("popular-resources")
					? b.views - a.views || new Date(b.latest).getTime() - new Date(a.latest).getTime()
					: new Date(b.latest).getTime() - new Date(a.latest).getTime());
				const limit = Math.max(0, Math.min(1000, Number(request?.numResources ?? 20)));
				const selected = entries.slice(0, limit).map((row) => ({ resourceRid: row.resource_rid }));
				return rest.endsWith("popular-resources")
					? json({ popularResources: selected })
					: json({ recentResources: selected });
			}
			if (
				rest === "/personal/get-favorites" ||
				rest === "/personal/get-favorites-by-formula"
			) {
				const request = (await body()) as Record<string, unknown> | null;
				const rids = favoriteRids(String(request?.userId ?? me.id));
				const orderedFavorites = rids
					.filter((rid) => resourceAllowed(rid, request ?? {}))
					.map((resourceRid) => ({ resourceRid }));
				return json({ orderedFavorites });
			}

			if (rest === "/personal/get-favorites-by-resources") {
				const request = (await body()) as Record<string, unknown> | null;
				const favorites = new Set(favoriteRids(String(request?.userId ?? me.id)));
				return json({
					favorites: Object.fromEntries(
						requestedResourceRids(request ?? {}).map((resourceRid) => [
							resourceRid,
							favorites.has(resourceRid),
						]),
					),
				});
			}

			if (
				rest === "/personal/insert-favorite" ||
				rest === "/personal/delete-favorite"
			) {
				const request = await body();
				if (!isKnown(request?.resourceRid))
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "Default:NotFound",
							errorInstanceId: crypto.randomUUID(),
							parameters: { resourceRid: request?.resourceRid },
						},
						{ status: 404 },
					);
				const rids = favoriteRids(request?.userId ?? me.id);
				const index = rids.indexOf(request.resourceRid);
				if (index >= 0) rids.splice(index, 1);
				saveFavoritesByUser();
				if (rest === "/personal/insert-favorite") {
					const desiredIndex = Number.isInteger(request.desiredIndex)
						? Math.max(0, Math.min(request.desiredIndex, rids.length))
						: 0;
					rids.splice(desiredIndex, 0, request.resourceRid);
					saveFavoritesByUser();
				}
				return new Response(null, { status: 204 });
			}

			if (
				rest === "/personal/insert-favorites" ||
				rest === "/personal/delete-favorites"
			) {
				const request = (await body()) as Record<string, unknown> | null;
				const resourceRids = [...new Set(requestedResourceRids(request ?? {}))];
				const missing = resourceRids.find((resourceRid) => !isKnown(resourceRid));
				if (missing)
					return json(
						{
							errorCode: "NOT_FOUND",
							errorName: "Default:NotFound",
							errorInstanceId: crypto.randomUUID(),
							parameters: { resourceRid: missing },
						},
						{ status: 404 },
					);
				const rids = favoriteRids(String(request?.userId ?? me.id));
				for (const resourceRid of resourceRids) {
					const index = rids.indexOf(resourceRid);
					if (index >= 0) rids.splice(index, 1);
				}
				if (rest === "/personal/insert-favorites") {
					const desiredIndex = Number.isInteger(request?.desiredIndex)
						? Math.max(0, Math.min(Number(request?.desiredIndex), rids.length))
						: 0;
					rids.splice(desiredIndex, 0, ...resourceRids);
				}
				await saveFavoritesByUser();
				return new Response(null, { status: 204 });
			}

			if (rest === "/personal/get-recently-viewed-resources") {
				const request = (await body()) as Record<string, unknown> | null;
				const numResources = Math.min(
					1000,
					Math.max(0, Number(request?.numResources ?? 100) || 0),
				);
				const recentlyViewedResources = [...viewedResources]
					.sort((a, b) => b[1].localeCompare(a[1]))
					.flatMap(([resourceRid, lastViewedAt]) =>
						resourceAllowed(resourceRid, request ?? {})
							? [{ resourceRid, lastViewedAt }]
							: [],
					)
					.slice(0, numResources);
				return json({ recentlyViewedResources });
			}

			if (rest === "/personal/get-last-viewed-timestamps") {
				const request = (await body()) as Record<string, unknown> | null;
				return json({
					lastViewedTimestamps: Object.fromEntries(
						requestedResourceRids(request ?? {}).flatMap((resourceRid) => {
							const viewedAt = viewedResources.get(resourceRid);
							return viewedAt ? [[resourceRid, viewedAt]] : [];
						}),
					),
				});
			}

			if (rest === "/personal/get-resource-view-counts") {
				const request = (await body()) as Record<string, unknown> | null;
				return json({
					resourceViewCounts: Object.fromEntries(
						requestedResourceRids(request ?? {}).map((resourceRid) => [
							resourceRid,
							viewsOf.get(resourceRid) ?? 0,
						]),
					),
				});
			}

			if (rest === "/personal/get-resource-kind-view-counts") {
				const request = (await body()) as Record<string, unknown> | null;
				const resourceKindViewCounts: Record<string, number> = {};
				for (const [resourceRid, views] of viewsOf) {
					if (!resourceAllowed(resourceRid, request ?? {})) continue;
					const kind = resourceKindOf(resourceRid);
					const key = `${kind.resourceService}:${kind.resourceType}`;
					resourceKindViewCounts[key] = (resourceKindViewCounts[key] ?? 0) + views;
				}
				return json({ resourceKindViewCounts });
			}

			if (rest === "/profile/patch-profile") {
				const request = await body();
				const patch = request?.profilePatch;
				if (!patch || typeof patch.userId !== "string")
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Default:InvalidArgument",
						},
						{ status: 400 },
					);
				if (!profileOf(patch.userId)) return notFound(patch.userId);
				if (patch.userId !== me.id)
					return json(
						{
							errorCode: "PERMISSION_DENIED",
							errorName: "Default:PermissionDenied",
						},
						{ status: 403 },
					);
				const updated = { ...savedProfiles[patch.userId] };
				const picture = patch.setImageUrl;
				const bytes = dataImage(picture);
				if (typeof picture === "string" && picture.startsWith("data:")) {
					if (!bytes)
						return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
					try {
						await saveAvatar(me.id, bytes);
					} catch {
						return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
					}
				} else if (patch.overwrite === true && (picture === null || picture === "")) await removeAvatar(me.id);
				for (const field of profileFields) {
					if (field === "imageUrl") continue;
					const value = patch[`set${field[0].toUpperCase()}${field.slice(1)}`];
					if (
						value !== undefined &&
						value !== null &&
						typeof value !== "string"
					)
						return json(
							{
								errorCode: "INVALID_ARGUMENT",
								errorName: "Default:InvalidArgument",
							},
							{ status: 400 },
						);
					if (value != null) updated[field] = value;
					else if (patch.overwrite === true) updated[field] = null;
				}
				savedProfiles[patch.userId] = updated;
				await saveProfiles();
				return json({ patchedProfile: profileOf(patch.userId) });
			}

			if (rest === "/profile/get-profiles") {
				const persisted = (await kvGet<typeof savedProfiles>("people", "profiles")) ?? {};
				const ids = idsFrom(await body());
				return json({ profiles: Object.fromEntries(ids.flatMap((id) => {
					const principal = principals.find((p) => p.id === id);
					return principal ? [[id, toProfile(principal, persisted)]] : [];
				})) });
			}

			if (rest === "/users/get-batch" || rest === "/users/batch") {
				return json(profilesMap(idsFrom(await body())));
			}

			if (rest === "/profile/search-profiles") {
				const persisted = (await kvGet<typeof savedProfiles>("people", "profiles")) ?? {};
				const req = (await body()) as {
					query?: string;
					pageSize?: number;
					pageStart?: string;
				} | null;
				const size = Math.min(Math.max(Number(req?.pageSize) || 50, 1), 200);
				const start = Number(req?.pageStart) || 0;
				const q = String(req?.query ?? "")
					.trim()
					.toLowerCase();
				const matches = principals.filter(
					(p) =>
						!q ||
						[p.username, p.displayName, p.email, ...Object.values(persisted[p.id] ?? {})].some((v) =>
							typeof v === "string" && v.toLowerCase().includes(q),
						),
				);
				const values = matches.slice(start, start + size).map((principal) => toProfile(principal, persisted));
				return json({
					values,
					nextPageStart:
						start + size < matches.length ? String(start + size) : null,
				});
			}

			if (rest === "/profile/get-edit-profile-permission") {
				const req = (await body()) as { userId?: string } | null;
				const allowed = !!profileOf(req?.userId ?? "") && req?.userId === me.id;
				return json({
					editProfilePermission: allowed
						? { type: "allowed", allowed: {} }
						: { type: "denied", denied: {} },
				});
			}

			if (rest === "/profile/get-profile-field-settings") {
				const request = (await body()) as { userId?: string } | null;
				const editable = !!profileOf(request?.userId ?? me.id) && (request?.userId ?? me.id) === me.id;
				return json({
					profileFieldSettings: Object.fromEntries(
						[
							"givenName",
							"familyName",
							"primaryEmail",
							"jobTitle",
							"department",
							"location",
							"bio",
							"imageUrl",
						].map((id) => [id, { isEnabled: true, isEditable: editable }]),
					),
				});
			}

			return undefined;
		}

		if (method === "GET") {
			const match = /^\/profile\/([^/]+)(\/picture)?$/.exec(rest);
			if (!match) return undefined;
			const [, id, picture] = match;
			if (!profileOf(id)) return notFound(id);
			if (picture) return checkRateLimit("read", req) ?? serveAvatar(req, principalById(id === "current" ? me.id : id)?.id ?? id);
			return json(profileOf(id));
		}

		return undefined;
	},
};

export default svc;
