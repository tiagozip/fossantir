import { kvGet } from "../db";
import { listUsers } from "../lib/accounts";
import { operationsForResource, resolvePrincipal } from "../lib/authz";
import { state } from "../lib/compass-state";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { markingsHeldBy, missingMarkings } from "../lib/markings-enforce";
import { persistentMap } from "../lib/persistent-state";
import { byRid, me } from "../lib/store";
import quiver, { latestQuiverArtifact, listQuiverArtifactsForSearch } from "./quiver";
import { type Ctx, json, type Service } from "../router";

type Json = Record<string, any>;
export type StoredArtifact = {
	id: string;
	type: string;
	name: string;
	createdAt: string;
	modifiedAt: string;
	createdBy: string;
	modifiedBy?: string;
	data: Json;
	userCategories?: Record<string, string[]>;
};

const localSystemId = "ri.fossantir.main.artifact-system.local";
const { map: artifacts, save } = await persistentMap<string, StoredArtifact>(
	"artifact-service",
	"artifacts",
);
export { artifacts, save as saveArtifacts };
const { map: views, save: saveViews } = await persistentMap<string, unknown>("artifact-service", "views");
const { map: platformStatuses, save: saveStatuses } = await persistentMap<string, unknown>("artifact-service", "platform-statuses");
const { map: artifactTokens, save: saveTokens } = await persistentMap<string, { artifactId: string; userId: string; expiration: string; revoked?: boolean }>("artifact-service", "tokens");
const platformStatusOf = (item: StoredArtifact) => {
	const stored = platformStatuses.get(item.id) as Json | undefined;
	return stored?.platformStatus ?? item.data.platformStatus;
};
const namespaceRid = async () => (await kvGet<Json>("artifact-service", "settings"))?.namespaceRid ?? "ri.artifact.main.namespace.local";

const noContent = () => new Response(null, { status: 204 });
const idsOf = (input: unknown): string[] => {
	const value = input as Json | null;
	const list = Array.isArray(input) ? input : (value?.artifactIds ?? value?.ids ?? value?.gids ?? value?.localRids ?? value?.mids ?? value?.artifactRids ?? []);
	return (Array.isArray(list) ? list : []).map((item) => String(item?.id ?? item?.artifactId ?? item));
};
const allArtifacts = (): StoredArtifact[] => {
	const published = listQuiverArtifactsForSearch().map((item) => ({
		id: item.artifactRid, type: item.type, name: item.name,
		createdAt: item.created ?? "", modifiedAt: item.modified ?? "",
		createdBy: byRid(item.artifactRid)?.createdBy ?? "", data: item,
	}));
	return [...published.filter((item) => !artifacts.has(item.id)), ...artifacts.values()];
};
export const securityRid = (item: StoredArtifact) => String(item.data.authorizationId ?? item.data.gatekeeperRid ?? item.id);
const grantedOperations = async (item: StoredArtifact, userId: string, requested: string[] = []) => {
	const principal = await resolvePrincipal(userId);
	if (principal.disabled) return [];
	if (byRid(securityRid(item)) || principal.isAdmin) return operationsForResource(securityRid(item), principal, requested, true);
	const granted: string[] = item.data.permissions?.[userId] ?? (item.createdBy === userId ? ["compass:view", "compass:edit"] : []);
	return requested.length ? requested.filter((operation) => granted.includes(operation)) : granted;
};
export const accessFor = async (item: StoredArtifact | undefined, userId = currentUser().id, requested: string[] = []) => {
	if (!item) return { mandatory: "NO_ACCESS", discretionary: "NO_ACCESS" };
	const rid = securityRid(item);
	const principal = await resolvePrincipal(userId);
	const granted = await grantedOperations(item, userId, requested);
	const allowed = !principal.disabled && (requested.length ? requested.every((op) => granted.includes(op)) : granted.includes("compass:view"));
	const missing = await missingMarkings({ id: userId }, rid);
	const held = new Set((await markingsHeldBy(userId)).map((marking) => marking.id));
	const denied = missing.length > 0 || (item.data.markings ?? []).some((marking: string) => !held.has(marking));
	return { mandatory: denied ? "NO_ACCESS" : "HAS_ACCESS", discretionary: allowed ? "HAS_ACCESS" : "NO_ACCESS" };
};
const hasAccess = (access: Awaited<ReturnType<typeof accessFor>>) => access.mandatory === "HAS_ACCESS" && access.discretionary === "HAS_ACCESS";
export const canRead = async (item: StoredArtifact | undefined) => !!item && hasAccess(await accessFor(item));
export const canEdit = async (item: StoredArtifact | undefined) => !!item && hasAccess(await accessFor(item, currentUser().id, ["compass:edit"]));
const artifactView = (item: StoredArtifact) => ({
	created: { userId: item.createdBy, timestamp: item.createdAt },
	lastModified: { userId: item.modifiedBy ?? item.createdBy, timestamp: item.modifiedAt },
	tags: [],
	...item.data,
	...item,
	platformStatus: platformStatusOf(item),
	artifactId: item.id,
	artifactGid: item.id,
	userCategories: item.userCategories?.[currentUser().id] ?? [],
});
const searchView = async (item: StoredArtifact) => ({
	...artifactView(item),
	operations: (await canEdit(item)) ? ["gotham:artifact:edit"] : [],
});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value]);
const fieldValues = (item: StoredArtifact, field: string): unknown[] => {
	const [prefix, service, , type] = item.id.split(".");
	switch (field) {
		case "NAME": return listOf(item.name || undefined);
		case "DESCRIPTION": return listOf(item.data.description);
		case "ALL": return [item.name, ...listOf(item.data.description), ...listOf(item.data.tags)];
		case "TAGS": return listOf(item.data.tags);
		case "OBJECT_IDS": return listOf(item.data.objectIds);
		case "SERVICE": return listOf(item.data.service ?? (prefix === "ri" ? service : undefined));
		case "TYPE": return [...new Set([item.type, ...(prefix === "ri" ? [type] : [])])];
		case "CREATED_BY": return [item.createdBy];
		case "LAST_MODIFIED_BY": return [item.modifiedBy ?? item.createdBy];
		case "PUBLISHED": return [item.data.published !== false];
		case "REALM_ID": return listOf(item.data.realmId);
		case "USER_CATEGORIES": return item.userCategories?.[currentUser().id] ?? [];
		case "VIEWED_BY": return views.has(`${currentUser().id}:${item.id}`) ? [currentUser().id] : [];
		case "PLATFORM_STATUS_TYPE": return listOf((platformStatusOf(item) as Json | undefined)?.type);
		case "CREATED_TIME": return [item.createdAt];
		case "LAST_MODIFIED_TIME": return [item.modifiedAt];
		case "LAST_VIEW_TIME": return listOf((views.get(`${currentUser().id}:${item.id}`) as Json | undefined)?.lastViewedAt);
		default: return [];
	}
};
const words = (value: unknown) => String(value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
class UnsupportedQuery extends Error {}
const matches = (item: StoredArtifact, query: Json, userNames: Map<string, string>): boolean => {
	const clause = query[query.type];
	const texts = () => fieldValues(item, clause.field).map((value) => String(value).toLowerCase());
	const includesWords = (terms: string[]) => {
		const tokens = texts().flatMap((text) => [...words(text), ...text.split(/[^\p{L}\p{N}]+/u)]);
		return terms.length > 0 && terms.every((term) => tokens.some((token) => (term.endsWith("*") ? token.startsWith(term.slice(0, -1)) : token === term)));
	};
	switch (query.type) {
		case "all": return true;
		case "and": return clause.clauses.every((inner: Json) => matches(item, inner, userNames));
		case "or": return clause.clauses.some((inner: Json) => matches(item, inner, userNames));
		case "not": return !matches(item, clause.query, userNames);
		case "exact": return fieldValues(item, clause.field).some((value) => listOf(clause.value).map(String).includes(String(value)));
		case "exists": return fieldValues(item, clause.field).length > 0;
		case "match": return includesWords(words(clause.value));
		case "matchPhrase":
		case "matchPhrasePrefix": return texts().some((text) => text.includes(String(clause.value).toLowerCase()));
		case "pg": return includesWords(words(clause.query));
		case "user": return fieldValues(item, clause.field).some((id) => id === clause.query || (userNames.get(String(id)) ?? "").includes(String(clause.query).toLowerCase()));
		case "range": return fieldValues(item, clause.field).some((value) => {
			const time = Date.parse(String(value));
			return (clause.gte == null || time >= Date.parse(clause.gte)) && (clause.gt == null || time > Date.parse(clause.gt)) &&
				(clause.lte == null || time <= Date.parse(clause.lte)) && (clause.lt == null || time < Date.parse(clause.lt));
		});
		default: throw new UnsupportedQuery(String(query.type));
	}
};
const aggregate = (items: StoredArtifact[], requested: Json[]) => requested.map(({ name, aggregation }) => {
	if (aggregation?.type !== "terms") throw new UnsupportedQuery(String(aggregation?.type));
	const { field, buckets = 10, exclude } = aggregation.terms;
	const excluded = exclude?.type === "values" ? listOf(exclude.values) : [];
	const counts = new Map<string, number>();
	for (const item of items)
		for (const value of new Set(fieldValues(item, field).map(String)))
			if (!excluded.includes(value)) counts.set(value, (counts.get(value) ?? 0) + 1);
	const ranked = [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
	return { name, aggregation: { type: "terms", terms: { buckets: ranked.slice(0, buckets).map(([key, count]) => ({ key, count })) } } };
});
const patchKeys = new Set(["artifactId", "artifactGid", "addRelations", "removeRelations", "removeRelationTypes", "addObjectIds", "removeObjectIds", "removeTags", "tags", "applyIf"]);
const merged = (current: unknown, added: unknown, removed: unknown) => {
	const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
	const dropped = new Set(list(removed));
	return [...new Set([...list(current), ...list(added)])].filter((entry) => !dropped.has(entry));
};
const applyRequest = (previous: Json, request: Json): Json => ({
	...previous,
	...Object.fromEntries(Object.entries(request).filter(([key, value]) => !patchKeys.has(key) && value != null)),
	tags: merged(previous.tags, request.tags, request.removeTags),
	objectIds: merged(previous.objectIds, request.addObjectIds, request.removeObjectIds),
});

const handleArtifact = async ({ path, method, body, url, req }: Ctx, base: string) => {
	const parts = path.slice(base.length).split("/").filter(Boolean).map(decodeURIComponent);
	const [name, id] = parts;
	const key = `${method} ${name}`;
	if (name === "tags") {
		const configuration = async () => {
			const stored = await kvGet<typeof state>("compass", "state") ?? state;
			const valuesByCategory = new Map<string, { id: string; displayString: string }[]>();
			for (const tag of stored.tags) {
				const values = valuesByCategory.get(tag.category) ?? [];
				values.push({ id: tag.rid, displayString: tag.name });
				valuesByCategory.set(tag.category, values);
			}
			return { customCategory: null, categories: stored.categories.map(category => ({ id: category.rid, displayString: category.name, color: category.color, values: valuesByCategory.get(category.rid) ?? [] })) };
		};
		if (method === "GET" && id === "tag-configuration" && parts.length === 2) return json(await configuration());
		if (method === "POST" && id === "tag-configuration" && parts[2] === "v2" && parts.length === 3) return json(await configuration());
		if (method === "PUT" && id === "tag-configuration-bulk" && parts.length === 2) {
			const input = await body();
			if (!Array.isArray(input?.namespaces) || input.namespaces.some((namespace: unknown) => typeof namespace !== "string" || !namespace.trim())) return conjureErrorResponse("INVALID_ARGUMENT");
			const tagConfiguration = await configuration();
			return json({ namespaceToArtifactTagConfig: Object.fromEntries(input.namespaces.map((namespace: string) => [namespace, tagConfiguration])) });
		}
	}
	if (name === "user-categories" && parts.length === 1 && ["PUT", "DELETE"].includes(method)) {
		const input = await body();
		const artifactId = input?.artifactGid ?? input?.artifactId;
		if (typeof artifactId !== "string" || !artifactId.trim() || !Array.isArray(input?.userCategories) || input.userCategories.some((category: unknown) => typeof category !== "string" || !category.trim())) return conjureErrorResponse("INVALID_ARGUMENT");
		const found = artifacts.get(artifactId);
		if (!found || !(await canRead(found))) return resourceNotFound("Artifact:ArtifactNotFound", { artifactId });
		const userId = currentUser().id;
		const existing = found.userCategories?.[userId] ?? [];
		const requested: string[] = input.userCategories;
		const next = method === "PUT" ? [...new Set([...existing, ...requested])] : existing.filter(category => !requested.includes(category));
		found.userCategories = { ...(found.userCategories ?? {}), [userId]: next };
		await save();
		return noContent();
	}

	if (method === "GET" && name === "load" && id) {
		const found = allArtifacts().find((item) => item.id === id);
		return found && (await canRead(found)) ? json(await searchView(found)) : resourceNotFound("Artifact:ArtifactNotFound", { artifactId: id });
	}
	if (method === "PUT" && name === "load_many") {
		const loaded: [string, Json][] = [];
		const everything = new Map(allArtifacts().map((item) => [item.id, item]));
		for (const item of new Set(idsOf(await body()))) {
			const found = everything.get(item);
			if (found && (await canRead(found))) loaded.push([item, await searchView(found)]);
		}
		return json({ artifacts: Object.fromEntries(loaded) });
	}
	if (method === "POST" && name === "store_many") {
		const input = (await body()) ?? {};
		const requests: Json[] | undefined = Array.isArray(input.requests) ? input.requests : undefined;
		const list: Json[] = requests ?? (Array.isArray(input) ? input : (input.artifacts ?? []));
		if (requests?.some((item) => typeof (item?.artifactId ?? item?.artifactGid) !== "string" || (item.applyIf && item.applyIf.type !== "always"))) return conjureErrorResponse("INVALID_ARGUMENT");
		const now = new Date().toISOString();
		const everything = new Map(allArtifacts().map((item) => [item.id, item]));
		const idOf = (item: Json) => String(item.id ?? item.artifactId ?? item.artifactGid ?? "");
		for (const item of list) {
			const existing = everything.get(idOf(item));
			if (existing && !(await canEdit(existing))) return conjureErrorResponse("PERMISSION_DENIED");
		}
		for (const item of list) {
			const stored = idOf(item) || crypto.randomUUID();
			const previous = artifacts.get(stored) ?? everything.get(stored);
			const data = requests ? applyRequest(previous?.data ?? {}, item) : item;
			artifacts.set(stored, {
				id: stored,
				type: String(item.type ?? item.artifactType ?? (requests ? previous?.type : undefined) ?? "unknown"),
				name: String(item.name ?? (requests ? previous?.name : undefined) ?? ""),
				createdAt: previous?.createdAt ?? now,
				modifiedAt: now,
				modifiedBy: me.id,
				createdBy: previous?.createdBy ?? me.id,
				data,
				userCategories: previous?.userCategories,
			});
		}
		await save();
		return noContent();
	}
	if (method === "POST" && (name === "hard_delete" || name === "hard_delete_peer")) {
		const doomed = new Set(idsOf(await body()));
		for (const item of doomed) if (artifacts.has(item) && !(await canEdit(artifacts.get(item)))) return conjureErrorResponse("PERMISSION_DENIED");
		for (const item of doomed) artifacts.delete(item);
		await save();
		return noContent();
	}
	if ((method === "PUT" && ["search", "semantic-search", "recently_modified", "answer"].includes(name)) || (method === "POST" && name === "scroll")) {
		const input = (await body()) ?? {};
		const offset = Number(input.pagingToken ?? input.pageToken ?? input.offset ?? 0);
		const size = Number(input.pageSize ?? input.limit ?? 50);
		if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(size) || size < 0 || size > 1000) return conjureErrorResponse("INVALID_ARGUMENT");
		const query = typeof input.query === "object" ? input.query : undefined;
		const needle = String((query ? undefined : input.query) ?? input.text ?? input.question ?? "").toLowerCase();
		const archived = input.archivedFilter?.type;
		const defaultNamespace = input.namespaces?.length ? await namespaceRid() : undefined;
		const userNames = new Map(query ? (await listUsers()).map((user) => [user.id, `${user.username} ${user.displayName}`.toLowerCase()]) : []);
		const allowed: StoredArtifact[] = [];
		try {
			for (const item of allArtifacts()) {
				if (archived === "unarchivedOnly" && item.data.archived) continue;
				if (archived === "archivedOnly" && !item.data.archived) continue;
				if (defaultNamespace && !input.namespaces.includes(item.data.security?.mandatorySecurity2?.namespace ?? defaultNamespace)) continue;
				if (query && !matches(item, query, userNames)) continue;
				if (input.artifactType && item.type !== input.artifactType) continue;
				if (input.modifiedAfter && item.modifiedAt <= input.modifiedAfter) continue;
				if (needle && !`${item.name} ${JSON.stringify(item.data)}`.toLowerCase().includes(needle)) continue;
				if (hasAccess(await accessFor(item))) allowed.push(item);
			}
			const sort: Json[] = Array.isArray(input.sort) && input.sort.length ? input.sort : [{ field: "LAST_MODIFIED_TIME", order: "DESCENDING" }];
			allowed.sort((a, b) => {
				for (const { field, order } of sort) {
					const compared = String(fieldValues(a, field)[0] ?? "").localeCompare(String(fieldValues(b, field)[0] ?? ""));
					if (compared) return order === "DESCENDING" ? -compared : compared;
				}
				return a.id.localeCompare(b.id);
			});
			if (name === "answer") {
				const found = allowed.slice(offset, offset + size);
				return json({ answer: found.length ? found.map((item) => item.data.description ?? item.name).join("\n") : null, sources: found.map((item) => ({ artifactId: item.id, name: item.name })) });
			}
			const next = size > 0 && offset + size < allowed.length ? String(offset + size) : null;
			return json({
				artifacts: await Promise.all(allowed.slice(offset, offset + size).map(searchView)),
				aggregations: aggregate(allowed, input.aggregations ?? []),
				pagingToken: next,
				nextPageToken: next,
			});
		} catch (error) {
			if (error instanceof UnsupportedQuery) return conjureErrorResponse("INVALID_ARGUMENT");
			throw error;
		}
	}

	switch (key) {
		case "GET ontology":
			return json({ artifactTypes: [...new Set(allArtifacts().map((item) => item.type))].sort() });
		case "GET local_system_id":
			return json((await kvGet<Json>("artifact-service", "settings"))?.localSystemId ?? localSystemId);
		case "GET local_system": {
			const settings = await kvGet<Json>("artifact-service", "settings");
			const namespace = await namespaceRid();
			const requested = url.searchParams.get("namespaceRid");
			if (requested && requested !== namespace) return resourceNotFound("Artifact:NamespaceNotFound", { namespaceRid: requested });
			return json({ id: settings?.localSystemId ?? localSystemId, name: settings?.name ?? "fossantir", namespaces: [namespace] });
		}
		case "GET feature-flags":
			return json((await kvGet<Json>("artifact-service", "feature-flags")) ?? {});
		case "GET multitenancy-enabled":
			return json((await kvGet<Json>("artifact-service", "settings"))?.multitenancyEnabled ?? false);
		case "GET mid-aware":
			return json((await kvGet<Json>("artifact-service", "settings"))?.midAware ?? false);
		case "GET conjunctive-authorization-marking-categories": {
			const state = await kvGet<{ categories: Json[] }>("multipass-markings", "state");
			return json((state?.categories ?? []).filter((category) => !category.isDeleted && category.categoryType === "CONJUNCTIVE").map((category) => category.id));
		}
		case "GET namespace":
			return json(await namespaceRid());
		case "PUT add-namespace": {
			const input = await body();
			const ids = idsOf(input);
			if (!ids.length) return conjureErrorResponse("INVALID_ARGUMENT");
			const missing = ids.find((id) => !artifacts.has(id));
			if (missing) return resourceNotFound("Artifact:ArtifactNotFound", { artifactId: missing });
			for (const id of ids) if (!(await canEdit(artifacts.get(id)))) return conjureErrorResponse("PERMISSION_DENIED");
			const namespace = await namespaceRid();
			for (const id of ids) {
				const item = artifacts.get(id);
				if (!item) continue;
				item.data.security = { ...item.data.security, mandatorySecurity2: { ...item.data.security?.mandatorySecurity2, namespace } };
				item.modifiedAt = new Date().toISOString();
			}
			await save();
			return noContent();
		}
		case "GET authorization": {
			const item = allArtifacts().find((item) => item.id === id);
			return item && (await canRead(item)) ? json(securityRid(item)) : resourceNotFound("Artifact:ArtifactNotFound", { artifactId: id });
		}
		case "PUT store-view":
		case "PUT store-platform-status": {
			const input = await body();
			const artifactId = String(input?.artifactId ?? input?.id ?? "");
			const target = allArtifacts().find((item) => item.id === artifactId);
			if (!(await canRead(target))) return resourceNotFound("Artifact:ArtifactNotFound", { artifactId });
			if (name === "store-platform-status" && !(await canEdit(target))) return conjureErrorResponse("PERMISSION_DENIED");
			if (name === "store-view") {
				const viewKey = `${currentUser().id}:${artifactId}`;
				const previous = views.get(viewKey) as Json | undefined;
				views.set(viewKey, { count: (previous?.count ?? 0) + 1, lastViewedAt: new Date().toISOString(), view: input });
				await saveViews();
			} else {
				platformStatuses.set(artifactId, input);
				await saveStatuses();
			}
			return noContent();
		}
		case "DELETE token": {
			const input = await body();
			const value = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? (typeof input === "string" ? input : input?.token);
			const found = typeof value === "string" ? artifactTokens.get(value) : undefined;
			if (found?.userId === currentUser().id) {
				artifactTokens.set(value, { ...found, revoked: true });
				await saveTokens();
			}
			return noContent();
		}
		case "PUT token-with-expiration":
		case "PUT token-for-security":
		case "PUT service": {
			const input = (await body()) ?? {};
			const artifactId = name === "service" ? parts[2] : (id ?? input.artifactId ?? input.authorizationId);
			const authorizationId = input.authorizationId ?? input.security?.authorizationId;
			const item = allArtifacts().find((entry) => entry.id === artifactId || (authorizationId && securityRid(entry) === authorizationId));
			if (!item) return resourceNotFound("Artifact:ArtifactNotFound", { artifactId });
			if (!hasAccess(await accessFor(item))) return conjureErrorResponse("PERMISSION_DENIED");
			const seconds = Number(input.expirationSeconds ?? 3600);
			if (!Number.isFinite(seconds) || seconds <= 0) return conjureErrorResponse("INVALID_ARGUMENT");
			const token = crypto.randomUUID();
			const expiration = new Date(Date.now() + Math.min(seconds, 86400) * 1000).toISOString();
			artifactTokens.set(token, { artifactId: item.id, userId: currentUser().id, expiration });
			await saveTokens();
			return json({ token, expiration });
		}
		case "PUT gatekeeper-rids":
		case "PUT get-gatekeeper-operations":
		case "PUT has-gatekeeper-operations":
		case "PUT generally-available-artifact":
		case "PUT check-personal-artifact-permissions":
		case "PUT check-artifact-permissions":
		case "PUT has-gatekeeper-operations-bulk":
		case "PUT check-users-access-to-security":
		case "PUT check-users-access-v2": {
			const input = (await body()) ?? {};
			const all = allArtifacts();
			const requested = Array.isArray(input.operations) ? input.operations : [];
			const find = (key: string) => all.find((item) => item.id === key || securityRid(item) === key);
			if (name === "check-users-access-v2" || name === "check-users-access-to-security") {
				const item = find(id ?? input.artifactId ?? input.security?.authorizationId ?? input.securityId);
				if (item && !(await canRead(item))) return resourceNotFound("Artifact:ArtifactNotFound", { artifactId: item.id });
				const userIds = Array.isArray(input) ? input : (input.userIds ?? input.users ?? []);
				return json(Object.fromEntries(await Promise.all(userIds.map(async (userId: string) => [userId, await accessFor(item, userId, requested)]))));
			}
			const artifactIds = id ? [id] : (input.artifactId ? [input.artifactId] : idsOf(input));
			const result: Json = {};
			for (const artifactId of artifactIds) {
				const item = find(artifactId);
				const access = await accessFor(item, currentUser().id, requested);
				if (name === "gatekeeper-rids") {
					if (item && (await canRead(item))) result[artifactId] = securityRid(item);
				} else if (name === "get-gatekeeper-operations") {
					result[artifactId] = item && hasAccess(access) ? await grantedOperations(item, currentUser().id, requested) : [];
				} else if (name === "generally-available-artifact") {
					result[artifactId] = Boolean(item?.data.generallyAvailable);
				} else if (name.startsWith("has-gatekeeper")) result[artifactId] = hasAccess(access);
				else result[artifactId] = access;
			}
			if (name === "gatekeeper-rids") return json({ gatekeeperRidByArtifactId: result });
			return json(id || name === "has-gatekeeper-operations" ? (result[artifactIds[0]] ?? false) : result);
		}
		case "PUT localIds":
		case "PUT externalIds":
		case "PUT load_local_ids_from_gids":
		case "PUT load_gids_from_local_ids":
		case "PUT load_mids_from_gids":
		case "PUT load_mids_from_gids_v2":
		case "PUT load_gids_from_mids":
		case "PUT load_gids_from_mids_v2":
		case "PUT find-local-gids-from-remote-gids":
		case "PUT filter-peerable-artifact-ids": {
			const input = await body();
			const ids = idsOf(input);
			const all = allArtifacts();
			const result: Json = {};
			const field = name.includes("from_local") || name === "externalIds" ? "localId" : name.includes("from_mids") ? "mid" : "id";
			for (const key of ids) {
				const item = all.find((item) => String(field === "id" ? item.id : item.data[field] ?? item.id) === key || (name === "find-local-gids-from-remote-gids" && item.data.remoteGids?.includes(key)));
				if (!item || ((input?.shouldFilterBySecurity ?? url.searchParams.get("shouldFilterBySecurity") === "true") && !hasAccess(await accessFor(item)))) {
					if (input?.throwIfTranslationFails || url.searchParams.get("throwIfTranslationFails") === "true") return resourceNotFound("Artifact:TranslationFailed", { artifactId: key });
					continue;
				}
				if (name === "filter-peerable-artifact-ids" && item.data.peerable === false) continue;
				result[key] = name.includes("local_ids_from") || name === "localIds" ? (item.data.localId ?? item.id) : name.includes("mids_from") ? (item.data.mid ?? item.id) : item.id;
			}
			return name === "filter-peerable-artifact-ids" ? json(Object.keys(result)) : json(result);
		}
		default:
			return undefined;
	}
};

const handleVersioned = async (ctx: Ctx, base: string) => {
	const parts = ctx.path.slice(base.length).split("/").filter(Boolean).map(decodeURIComponent);
	if (ctx.method === "POST" && parts[0] === "bulk" && parts[1] === "latest") {
		const input = (await ctx.body()) ?? {};
		const loaded: [string, Json][] = [];
		const everything = new Map(allArtifacts().map((item) => [item.id, item]));
		for (const rid of new Set(idsOf(input.artifactRids ?? input))) {
			const found = everything.get(rid);
			if (found && (await canRead(found))) loaded.push([rid, latestQuiverArtifact(rid) ?? artifactView(found)]);
		}
		return json({ artifacts: Object.fromEntries(loaded) });
	}
	if (!base.startsWith("/quiver/") && ctx.method === "PUT" && parts[1] === "version" && parts[3] === "provenance") return quiver.handle({ ...ctx, path: ctx.path.replace(/^\/contour\/api/, "/quiver/api") });
	return undefined;
};

const service = (name: string, prefix: string, run: (ctx: Ctx, base: string) => Promise<Response | undefined>): Service => ({
	name,
	prefix,
	handle: (ctx) => run(ctx, prefix),
});

export const contourArtifacts = service("artifact-service-contour", "/contour/api/artifact", handleArtifact);
export const quiverArtifacts = service("artifact-service-quiver", "/quiver/api/artifact", handleArtifact);
export const rootArtifacts = service("artifact-service-root", "/artifacts/api/artifact", handleArtifact);
export const contourArtifactVersions = service("artifact-versions-contour", "/contour/api/artifacts/v1", handleVersioned);
export const quiverArtifactVersions = service("artifact-versions-quiver", "/quiver/api/artifacts/v1", handleVersioned);
