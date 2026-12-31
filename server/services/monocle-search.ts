import { pg } from "../db";
import {
	collectionsOf,
	state as compassState,
	tagsOf,
} from "../lib/compass-state";
import { readabilityFor, visibilityFor } from "../lib/access";
import { embed } from "../lib/embeddings";
import { can } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import {
	customInterfaceTypes,
	customSharedPropertyTypes,
	customTypeGroups,
	versionRid,
} from "../lib/ontology-changes";
import { byRid, type Resource, resources, schemaOf } from "../lib/store";
import { json, type Service } from "../router";
import { isTrashed, pathOf, trashedRids } from "./compass";
import { allActionTypes } from "./objects-writeback";
import {
	allLinkTypes,
	allObjectTypes,
	matchesClause,
	matchesEntityClause,
} from "./ontology-metadata";
import { listQuiverArtifactsForSearch } from "./quiver";
import { listSearchArounds } from "./opus-search-arounds";

const prefix = "/foundry-search/api";
const ontologyRid = "ri.ontology.main.ontology.fossantir";
type Filter = { type?: string; [key: string]: unknown };
const ROOT_NAMESPACE_RID =
	"ri.compass.main.folder.00000000-0000-0000-0000-000000000000";

const BUILTIN_VALUE_TYPES = [
	{
		rid: "ri.type-registry.main.value-type.string",
		apiName: "string",
		displayName: "String",
		description: "UTF-8 text value type",
		baseType: "STRING",
		permissioningRid: ROOT_NAMESPACE_RID,
	},
	{
		rid: "ri.type-registry.main.value-type.integer",
		apiName: "integer",
		displayName: "Integer",
		description: "32-bit signed integer value type",
		baseType: "INTEGER",
		permissioningRid: ROOT_NAMESPACE_RID,
	},
	{
		rid: "ri.type-registry.main.value-type.double",
		apiName: "double",
		displayName: "Double",
		description: "64-bit floating point value type",
		baseType: "DOUBLE",
		permissioningRid: ROOT_NAMESPACE_RID,
	},
	{
		rid: "ri.type-registry.main.value-type.boolean",
		apiName: "boolean",
		displayName: "Boolean",
		description: "Boolean value type",
		baseType: "BOOLEAN",
		permissioningRid: ROOT_NAMESPACE_RID,
	},
	{
		rid: "ri.type-registry.main.value-type.timestamp",
		apiName: "timestamp",
		displayName: "Timestamp",
		description: "ISO-8601 timestamp value type",
		baseType: "TIMESTAMP",
		permissioningRid: ROOT_NAMESPACE_RID,
	},
];

const BUILTIN_PUBLIC_DOCS = [
	{
		path: "/docs/foundry/data-integration/datasets",
		title: "Datasets",
		snippet: "Create, inspect, and query datasets across branches.",
		platform: "FOUNDRY",
		score: 1,
	},
	{
		path: "/docs/foundry/ontology/overview",
		title: "Ontology overview",
		snippet: "Model object types, properties, links, and actions.",
		platform: "FOUNDRY",
		score: 0.9,
	},
	{
		path: "/docs/foundry/analytics/quiver",
		title: "Quiver",
		snippet: "Analyze object sets and time series on a canvas.",
		platform: "FOUNDRY",
		score: 0.85,
	},
];

const matchesValueTypeClause = (
	vt: (typeof BUILTIN_VALUE_TYPES)[number],
	clause: unknown,
): boolean => {
	if (!clause || typeof clause !== "object") return true;
	const c = clause as Filter;
	const type =
		typeof c.type === "string"
			? c.type
			: Object.keys(c).find((k) => k !== "type");
	if (!type) return true;
	const val = c[type];
	if (type === "and")
		return (
			Array.isArray(val) &&
			val.every((part) => matchesValueTypeClause(vt, part))
		);
	if (type === "or")
		return (
			Array.isArray(val) && val.some((part) => matchesValueTypeClause(vt, part))
		);
	const matchString = (actual: string, matcher: unknown): boolean => {
		if (typeof matcher === "string") return actual === matcher;
		if (!matcher || typeof matcher !== "object") return true;
		const m = matcher as Filter;
		if (typeof m.exact === "string") return actual === m.exact;
		if (typeof m.contains === "string")
			return actual.toLowerCase().includes(m.contains.toLowerCase());
		return true;
	};
	if (type === "valueTypeBaseType")
		return vt.baseType.toUpperCase() === String(val).toUpperCase();
	if (type === "valueTypeApiName") return matchString(vt.apiName, val);
	if (type === "valueTypeDisplayName") return matchString(vt.displayName, val);
	if (type === "valueTypeDescription") return matchString(vt.description, val);
	if (type === "valueTypeRid") return matchString(vt.rid, val);
	if (type === "permissioningRid") return matchString(vt.permissioningRid, val);
	return true;
};

const compare = (actual: string, expected: unknown): boolean => {
	if (typeof expected === "string") return actual === expected;
	if (!expected || typeof expected !== "object") return false;
	const clause = expected as Filter;
	if (clause.type === "equals") return actual === clause.equals;
	if (clause.type === "contains" && typeof clause.contains === "string")
		return actual.toLowerCase().includes(clause.contains.toLowerCase());
	if (clause.type === "startsWith" && typeof clause.startsWith === "string")
		return actual.startsWith(clause.startsWith);
	return false;
};

const compareTime = (actualIso: string, expected: unknown): boolean => {
	if (!expected || typeof expected !== "object") return true;
	const clause = expected as Filter;
	const t = Date.parse(actualIso);
	if (Number.isNaN(t)) return false;
	if (typeof clause.gt === "string" && !(t > Date.parse(clause.gt)))
		return false;
	if (typeof clause.gte === "string" && !(t >= Date.parse(clause.gte)))
		return false;
	if (typeof clause.lt === "string" && !(t < Date.parse(clause.lt)))
		return false;
	if (typeof clause.lte === "string" && !(t <= Date.parse(clause.lte)))
		return false;
	return true;
};

const projectRidOf = (resource: Resource): string | null => {
	if (resource.type === "compass-project") return resource.rid;
	const seen = new Set<string>();
	let parent = resource.parent;
	while (parent && !seen.has(parent)) {
		const node = byRid(parent);
		if (node?.type === "compass-project") return node.rid;
		seen.add(parent);
		parent = node?.parent ?? null;
	}
	return null;
};

const indexedResourceOf = (resource: Resource) => ({
	resource: {
		rid: resource.rid,
		name: resource.name,
		description: resource.description ?? null,
		path: pathOf(resource),
		isInTrash: isTrashed(resource),
		trashStatus: isTrashed(resource)
			? trashedRids.has(resource.rid)
				? "DIRECTLY_TRASHED"
				: "INDIRECTLY_TRASHED"
			: "NOT_TRASHED",
		created: { time: resource.createdAt, userId: resource.createdBy },
		modified: { time: resource.updatedAt, userId: resource.createdBy },
	},
	tags: tagsOf(resource.rid),
	collections: collectionsOf(resource.rid),
});

const highlightsFor = (resource: Resource, text: string) => {
	if (!text) return {};
	const highlights: Record<string, string[]> = {};
	if (resource.name.toLowerCase().includes(text))
		highlights.name = [resource.name];
	if ((resource.description ?? "").toLowerCase().includes(text))
		highlights.description = [resource.description as string];
	return highlights;
};

const matches = (resource: Resource, filter: unknown): boolean => {
	if (filter == null) return true;
	if (typeof filter !== "object") return false;
	const clause = filter as Filter;
	const type =
		typeof clause.type === "string"
			? clause.type
			: Object.keys(clause).find((k) => k !== "type");
	if (!type) return true;
	const value = clause[type];
	if (type === "and")
		return (
			Array.isArray(value) && value.every((part) => matches(resource, part))
		);
	if (type === "or")
		return (
			Array.isArray(value) && value.some((part) => matches(resource, part))
		);
	if (type === "not") return !matches(resource, value);
	if (type === "name" || type === "displayName")
		return compare(resource.name, value);
	if (type === "description") return compare(resource.description ?? "", value);
	if (type === "createdBy") return compare(resource.createdBy, value);
	if (type === "createdAt") return compareTime(resource.createdAt, value);
	if (type === "lastModified" || type === "installationLastUpdatedAt")
		return compareTime(resource.updatedAt, value);
	if (type === "isProject")
		return (resource.type === "compass-project") === value;
	if (type === "isNamespace")
		return (resource.rid === ROOT_NAMESPACE_RID) === value;
	if (type === "trashStatus")
		return (
			value ===
			(isTrashed(resource)
				? trashedRids.has(resource.rid)
					? "DIRECTLY_TRASHED"
					: "INDIRECTLY_TRASHED"
				: "NOT_TRASHED")
		);
	if (type === "inTrash") return value === isTrashed(resource);
	if (type === "pathClause") return compare(pathOf(resource), value);
	if (type === "inPath" && typeof value === "string")
		return pathOf(resource).startsWith(value);
	if (type === "autosaveStatus") return value === "NOT_AUTOSAVED";
	if (type === "hidePreviewsIfBackingResourcesVisible") return true;
	if (type === "hasSchema") return Boolean(schemaOf(resource.rid)) === value;
	if (type === "columns") {
		const schema = schemaOf(resource.rid);
		const cols = schema?.fields ?? [];
		return cols.some((col) => compare(col.name, value));
	}
	if (type === "branches") {
		if (typeof value === "boolean")
			return (resource.type === "dataset") === value;
		return resource.type === "dataset" && compare("master", value);
	}
	if (type === "collections") {
		const rids = collectionsOf(resource.rid);
		if (typeof value === "boolean") return rids.length > 0 === value;
		if (Array.isArray(value)) return value.some((rid) => rids.includes(rid));
		return rids.some((rid) => compare(rid, value));
	}
	if (type === "tags" || type === "tagRid") {
		const rids = tagsOf(resource.rid);
		if (typeof value === "boolean") return rids.length > 0 === value;
		if (Array.isArray(value)) return value.some((rid) => rids.includes(rid));
		return rids.some((rid) => compare(rid, value));
	}
	if (type === "statusType") {
		const st = compassState.statuses.get(resource.rid) as
			| { status?: { type?: string } }
			| undefined;
		const statusType = st?.status?.type ?? "NONE";
		return compare(statusType, value);
	}
	if (type === "deprecated") {
		const st = compassState.statuses.get(resource.rid) as
			| { status?: { type?: string } }
			| undefined;
		return (st?.status?.type === "DEPRECATED") === value;
	}
	if (type === "isEndorsed") {
		const st = compassState.statuses.get(resource.rid) as
			| { status?: { type?: string } }
			| undefined;
		const endorsed =
			st?.status?.type === "ENDORSED" || collectionsOf(resource.rid).length > 0;
		return endorsed === value;
	}
	if (
		type === "linkedItem" ||
		type === "isPreviewResource" ||
		type === "isProjectPreview"
	)
		return value === false;
	if (type === "resourceType")
		return (
			compare(resource.rid.split(".")[3], value) ||
			compare(resource.type, value) ||
			compare(resource.type.startsWith("compass-") ? "FOLDER" : "FILE", value)
		);
	if (type === "service" || type === "serviceInstanceType")
		return compare(resource.rid.split(".")[1], value);
	if (type === "instance") return compare(resource.rid.split(".")[2], value);
	if (type === "inRids")
		return Array.isArray(value) && value.includes(resource.rid);
	if (type === "inNamespaceRids")
		return Array.isArray(value) && value.includes(ROOT_NAMESPACE_RID);
	if (type === "inPortfolioRids") return false;
	if (type === "inProjectRids") {
		if (!Array.isArray(value)) return false;
		const projectRid = projectRidOf(resource);
		return projectRid !== null && value.includes(projectRid);
	}
	return false;
};

export const filterCompassResources = async (
	query: Record<string, unknown>,
	legacy: boolean,
	visible: (rid: string) => boolean = () => true,
) => {
	const readable = await readabilityFor();
	const rawText = legacy
		? (query.text ??
			(query.textQuery as Record<string, unknown> | undefined)?.text)
		: (query.textQuery as Record<string, unknown> | undefined)?.text;
	const text = typeof rawText === "string" ? rawText.toLowerCase().trim() : "";
	const types = legacy
		? query.includeResources
		: (query.textQuery as Record<string, unknown> | undefined)?.resourceTypes;
	const found = resources.filter((resource) => {
		if (!readable(resource.rid) || !visible(resource.rid)) return false;
		if (!matches(resource, query.filter)) return false;
		if (
			Array.isArray(types) &&
			types.length &&
			!types.includes(resource.type.startsWith("compass-") ? "FOLDER" : "FILE")
		)
			return false;
		return (
			!text ||
			`${resource.name} ${resource.description ?? ""} ${resource.rid}`
				.toLowerCase()
				.includes(text)
		);
	});
	return { found, text };
};

const sortCompassResources = (found: Resource[], sort: unknown) => {
	if (!sort || typeof sort !== "object") return;
	const s = sort as { category?: string; field?: string; order?: string };
	const category = s.category ?? s.field;
	const direction = s.order === "DESC" ? -1 : 1;
	found.sort((a, b) => {
		const left =
			category === "LAST_MODIFIED"
				? a.updatedAt
				: category === "CREATED"
					? a.createdAt
					: a.name;
		const right =
			category === "LAST_MODIFIED"
				? b.updatedAt
				: category === "CREATED"
					? b.createdAt
					: b.name;
		return (
			direction * (left.localeCompare(right) || a.rid.localeCompare(b.rid))
		);
	});
};

const extractPageToken = (
	request: Record<string, unknown>,
	legacy: boolean,
): number => {
	const paging = request?.pagingProperties as
		| Record<string, unknown>
		| undefined;
	const token = legacy
		? (paging?.pageToken ??
			(typeof request?.scrollId === "string" ? request.scrollId : undefined) ??
			String(request?.offset ?? 0))
		: ((
				paging?.searchAfterPagingProperties as
					| Record<string, unknown>
					| undefined
			)?.searchAfterPageToken ??
			(paging?.pageTokenPagingProperties as Record<string, unknown> | undefined)
				?.pageToken ??
			paging?.pageToken);
	return typeof token === "string" && /^\d+$/.test(token) ? Number(token) : 0;
};

const customEntitySearch = (items: Record<string, unknown>[], request: Record<string, unknown>) => {
	const query = String(request.query ?? request.searchText ?? "").toLowerCase();
	const matched = items.filter((item) =>
		(!query || JSON.stringify(item).toLowerCase().includes(query)) &&
		(!Array.isArray(request.ontologyRids) || !request.ontologyRids.length || request.ontologyRids.includes(ontologyRid)) &&
		matchesEntityClause(item, request.clause as { type?: string } | undefined),
	);
	const offset = Math.max(0, Number(request.pageToken) || 0);
	const limit = Math.min(500, Math.max(1, Number(request.pageSizeLimit) || 100));
	return { rows: matched.slice(offset, offset + limit), total: matched.length, nextPageToken: offset + limit < matched.length ? String(offset + limit) : null };
};

const warmedSchemas = new Map<string, ReturnType<typeof schemaOf>>();
const cachedSchemaOf = (rid: string) => warmedSchemas.get(rid) ?? schemaOf(rid);

const svc: Service = {
	name: "monocleSearchApi",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		if (
			method === "GET" &&
			rest === "/ontology/v1/semanticSearch/objectTypes/status"
		) {
			const types = allObjectTypes();
			const { vectors } = await embed(types.map((type) => `${type.apiName} ${type.displayMetadata.displayName}`), "local-hashing-384");
			const indexedObjectTypes = vectors.filter((vector) => vector.some((value) => value !== 0)).length;
			return json({ status: indexedObjectTypes ? "READY" : "EMPTY", isEnabled: indexedObjectTypes > 0, indexedObjectTypes });
		}
		if (method !== "POST") return undefined;
		if (rest === "/check-features") {
			const request = (await body()) ?? {};
			const rid = request.resource?.rid;
			if (typeof rid !== "string")
				return json({ result: (request.features ?? ["SEMANTIC_SEARCH"]).filter((feature: string) => feature === "SEMANTIC_SEARCH") });
			const rows = await pg`select key from kv where namespace = 'notepad' and key = ${rid}`;
			return json({ result: rows.length && await can(currentUser().id, rid, "compass:view") ? (request.features ?? []).filter((feature: string) => feature === "SEMANTIC_SEARCH") : [] });
		}
		if (rest === "/notepad/v0/semanticSearch") {
			const request = (await body()) ?? {};
			const query = String(request.query ?? request.text ?? request.semanticQuery ?? request.searchText ?? "");
			const rows = await pg`select key, value from kv where namespace = 'notepad'`;
			const candidates = rows.flatMap((row) => {
				const resource = byRid(row.key);
				if (!resource || resource.type !== "notepad" || isTrashed(resource)) return [];
				if (request.resource?.rid && request.resource.rid !== row.key) return [];
				const text = String(row.value.contents ?? "");
				return [{ rid: row.key as string, name: resource.name, text }];
			});
			const allowed = await Promise.all(candidates.map((item) => can(currentUser().id, item.rid, "compass:view")));
			const readable = candidates.filter((_item, index) => allowed[index]);
			const { vectors } = await embed([query, ...readable.map((item) => `${item.name} ${item.text}`)], "local-hashing-384");
			const results = readable.map((item, index) => ({
				rid: item.rid,
				resourceRid: item.rid,
				name: item.name,
				score: vectors[0].reduce((sum, value, dimension) => sum + value * vectors[index + 1][dimension], 0),
			})).filter((item) => !query || item.score > Math.max(0, Number(request.similarityThreshold) || 0)).sort((a, b) => b.score - a.score || a.rid.localeCompare(b.rid));
			const offset = Math.max(0, Number(request.pageToken) || 0);
			const limit = Math.min(100, Math.max(1, Number(request.limit ?? request.pageSize) || 20));
			return json({ results: results.slice(offset, offset + limit), totalHits: results.length, nextPageToken: offset + limit < results.length ? String(offset + limit) : null });
		}
		if (rest === "/notepad/v0/search") {
			const request = (await body()) ?? {};
			const query = String(
				request.query ?? request.text ?? request.semanticQuery ?? request.searchText ?? "",
			).toLowerCase();
			const visible = await visibilityFor();
			const found = resources.filter(
				(resource) =>
					resource.type === "notepad" &&
					visible(resource.rid) &&
					(!query || resource.name.toLowerCase().includes(query)),
			);
			return json({
				results: found.map((resource) => ({
					rid: resource.rid,
					resourceRid: resource.rid,
					name: resource.name,
					score: 1,
				})),
				nextPageToken: null,
				totalHits: found.length,
			});
		}
		if (rest === "/media/v0/documents/semantic-search")
			return json({ results: [] });
		if (rest === "/media/v0/documents/get-search-types")
			return json({ searchTypes: [] });
		if (rest === "/media/v0/documents/get-used-embedding-models")
			return json({ models: [] });
		if (rest === "/monocle/v0/warmCache") {
			warmedSchemas.clear();
			for (const row of await pg`select dataset_rid, branch_id, fields from dataset_schemas where branch_id = 'master'`) {
				const fields = typeof row.fields === "string" ? JSON.parse(row.fields) : row.fields;
				if (Array.isArray(fields)) warmedSchemas.set(row.dataset_rid, { datasetRid: row.dataset_rid, branchId: row.branch_id, fields });
			}
			return json({});
		}
		if (rest === "/monocle/v0/search") {
			const request = (await body()) ?? {};
			const clause = request.clause ?? request.filter;
			const visible = await visibilityFor();
			const found = resources.filter((resource) => visible(resource.rid) && matches(resource, clause));
			sortCompassResources(found, request.sort);
			const offset = Number.isInteger(request.offset)
				? Math.max(0, request.offset as number)
				: 0;
			const limit = Number.isInteger(request.limit)
				? Math.max(0, Math.min(request.limit as number, 5000))
				: 100;
			const fetchSchema = request.fetchSchema !== false;
			const hits = found.slice(offset, offset + limit).map((resource) => {
				const schema = fetchSchema ? cachedSchemaOf(resource.rid) : undefined;
				return {
					rid: resource.rid,
					name: resource.name,
					location: pathOf(resource),
					inTrash: isTrashed(resource),
					columns: schema
						? {
								master: schema.fields.map((col) => ({
									name: col.name,
									type: col.type,
								})),
							}
						: undefined,
				};
			});
			return json({
				hits,
				totalHits: found.length,
				total: found.length,
			});
		}
		if (rest === "/type-registry/v0/search/value-types") {
			const request = (await body()) ?? {};
			const matched = BUILTIN_VALUE_TYPES.filter((vt) =>
				matchesValueTypeClause(vt, request.clause),
			);
			const offset = Math.max(0, Number(request.pageToken) || 0);
			const limit = Math.min(
				500,
				Math.max(1, Number(request.pageSizeLimit) || 100),
			);
			const page = matched.slice(offset, offset + limit);
			return json({
				valueTypes: page.map((indexedValueType) => ({ indexedValueType })),
				totalResults: matched.length,
				nextPageToken:
					offset + limit < matched.length ? String(offset + limit) : null,
			});
		}
		if (
			rest === "/publicdocs/v0/hybrid-search" ||
			rest === "/publicdocs/v0/lexical-search" ||
			rest === "/publicdocs/v0/semantic-search" ||
			rest === "/publicdocs/v0/search"
		) {
			const request = (await body()) ?? {};
			const q =
				typeof request.query === "string"
					? request.query.trim().toLowerCase()
					: "";
			const limit = Number.isInteger(request.limit)
				? Math.max(1, Math.min(request.limit as number, 100))
				: 20;
			const matched = BUILTIN_PUBLIC_DOCS.filter(
				(doc) =>
					!q ||
					doc.title.toLowerCase().includes(q) ||
					doc.snippet.toLowerCase().includes(q) ||
					doc.path.toLowerCase().includes(q),
			).slice(0, limit);
			if (rest === "/publicdocs/v0/semantic-search" || rest === "/publicdocs/v0/hybrid-search") {
				const { vectors } = await embed([q, ...matched.map((doc) => `${doc.title} ${doc.snippet}`)], "local-hashing-384");
				const queryVector = vectors[0];
				return json({ results: matched.map((doc, index) => ({ ...doc, score: vectors[index + 1].reduce((score, value, i) => score + value * queryVector[i], 0) })).sort((a, b) => b.score - a.score) });
			}
			return json({ results: matched });
		}
		if (
			rest === "/ontology/v1/search/objectTypes" ||
			rest === "/ontology/v2/search/objectTypes"
		) {
			const request = (await body()) ?? {};
			const included: string[] = Array.isArray(request.includedObjectTypeRids)
				? request.includedObjectTypeRids
				: [];
			const excluded: string[] = Array.isArray(request.excludedObjectTypeRids)
				? request.excludedObjectTypeRids
				: [];
			const rows = allObjectTypes().filter(
				(ot) =>
					(!included.length || included.includes(ot.rid)) &&
					!excluded.includes(ot.rid) &&
					(!Array.isArray(request.ontologyRids) ||
						!request.ontologyRids.length ||
						request.ontologyRids.includes(ontologyRid)) &&
					matchesClause(ot, request.clause),
			);
			rows.sort(
				(a, b) =>
					a.displayMetadata.displayName.localeCompare(
						b.displayMetadata.displayName,
					) * (request.sort?.order === "DESCENDING" ? -1 : 1),
			);
			const offset = Math.max(0, Number(request.pageToken) || 0);
			const limit = Math.min(
				500,
				Math.max(1, Number(request.pageSizeLimit) || 100),
			);
			const hits = rows.slice(offset, offset + limit).map((objectType) => ({
				objectType,
				ontologyRid,
				ontologyVersion: versionRid(),
			}));
			return json({
				objectTypes: hits,
				totalResults: rows.length,
				nextPageToken:
					offset + limit < rows.length ? String(offset + limit) : null,
			});
		}
		if (rest === "/ontology/v1/search/actionTypes" || rest === "/ontology/v1/search/linkTypes") {
			const request = (await body()) ?? {};
			const actions = rest.endsWith("actionTypes");
			const rows = actions
				? allActionTypes().filter((actionType) =>
					matchesEntityClause({ ...actionType.metadata, rid: actionType.metadata.rid }, request.clause))
				: allLinkTypes().filter((linkType) => matchesEntityClause(linkType, request.clause));
			const query = String(request.searchText ?? request.query ?? "").toLowerCase();
			const filtered = rows.filter((item) =>
				(!query || JSON.stringify(item).toLowerCase().includes(query)) &&
				(!Array.isArray(request.ontologyRids) || !request.ontologyRids.length || request.ontologyRids.includes(ontologyRid)),
			);
			const offset = Math.max(0, Number(request.pageToken) || 0);
			const limit = Math.min(500, Math.max(1, Number(request.pageSizeLimit) || 100));
			const key = actions ? "actionTypes" : "linkTypes";
			const entity = actions ? "actionType" : "linkType";
			return json({
				[key]: filtered.slice(offset, offset + limit).map((item) => ({ [entity]: item, ontologyRid, ontologyVersion: versionRid() })),
				totalResults: filtered.length,
				nextPageToken: offset + limit < filtered.length ? String(offset + limit) : null,
			});
		}
		if (rest === "/ontology/v1/search/sharedPropertyTypes") {
			const result = customEntitySearch(customSharedPropertyTypes() as Record<string, unknown>[], (await body()) ?? {});
			return json({ sharedPropertyTypes: result.rows.map((sharedPropertyType) => ({ sharedPropertyType, ontologyRid, ontologyVersion: versionRid() })), totalResults: result.total, nextPageToken: result.nextPageToken });
		}
		if (rest === "/ontology/v1/search/interfaceTypes") {
			const result = customEntitySearch(customInterfaceTypes() as Record<string, unknown>[], (await body()) ?? {});
			return json({ interfaceTypes: result.rows.map((interfaceType) => ({ interfaceType, ontologyRid, ontologyVersion: versionRid() })), totalResults: result.total, nextPageToken: result.nextPageToken });
		}
		if (rest === "/ontology/v1/search/typeGroups") {
			const result = customEntitySearch(customTypeGroups() as Record<string, unknown>[], (await body()) ?? {});
			return json({ typeGroups: result.rows.map((typeGroup) => ({ typeGroup, ontologyRid, ontologyVersion: versionRid() })), totalResults: result.total, nextPageToken: result.nextPageToken });
		}
		if (rest === "/ontology/v1/search/titleInCombinedEntityType") {
			const request = (await body()) ?? {};
			const q =
				typeof request.searchText === "string"
					? request.searchText.toLowerCase()
					: "";
			const objectMatches = allObjectTypes()
				.filter(
					(ot) =>
						!q ||
						ot.displayMetadata.displayName.toLowerCase().includes(q) ||
						ot.apiName.toLowerCase().includes(q),
				)
				.map((ot) => ({
					type: "objectType",
					objectType: {
						objectType: ot,
						ontologyRid,
						ontologyVersion: versionRid(),
					},
				}));
			return json({
				entities: objectMatches,
				totalResults: objectMatches.length,
				nextPageToken: null,
			});
		}
		if (
			rest === "/opus/search-arounds/v0/search" ||
			rest === "/opus/search-arounds-v2/v0/search"
		) {
			const request = (await body()) ?? {};
			const v2 = rest.includes("search-arounds-v2");
			const wanted: string[] = request.clause?.startingTypeMatchesAnyClause ?? [];
			const text = String(request.query ?? request.text ?? "").toLowerCase();
			const readable = await readabilityFor();
			const rows = listSearchArounds().filter((item) => {
				if (!readable(item.searchAroundRid)) return false;
				const starting = item.searchAround.startingObjectTypes ?? item.searchAround.steps?.slice(0, 1).map((step) => step.objectTypeRid) ?? [];
				return item.generation === (v2 ? 2 : 1) && (!wanted.length || wanted.some((rid) => starting.includes(rid))) && (!text || item.name.toLowerCase().includes(text));
			});
			const offset = Math.max(0, Number(request.pagingProperties?.pageToken) || 0);
			const limit = Math.min(500, Math.max(1, Number(request.limit ?? request.pagingProperties?.limit) || 100));
			const token = offset + limit < rows.length ? String(offset + limit) : null;
			return json({ result: rows.slice(offset, offset + limit).map((item) => ({ [v2 ? "indexedSearchAroundV2" : "indexedSearchAround"]: item, highlights: {} })), nextPageToken: token, scrollId: token, totalHits: rows.length });
		}
		if (rest === "/quiver/v0/search") {
			const request = (await body()) ?? {};
			const query =
				(request.body as Record<string, unknown> | undefined) ??
				(request.query as Record<string, unknown> | undefined) ??
				request;
			const text =
				typeof query.text === "string" ? query.text.trim().toLowerCase() : "";
			const filterType =
				typeof query.type === "string" ? query.type.toUpperCase() : undefined;
			const inputFilter = query.inputType as
				| { type?: string; objectTypeId?: string }
				| undefined;
			const outputFilter = query.outputType as
				| { type?: string; objectTypeId?: string }
				| undefined;

			const allArtifacts = listQuiverArtifactsForSearch();
			const matched = allArtifacts.filter((item) => {
				if (filterType && item.type !== filterType) return false;
				if (
					text &&
					!item.name.toLowerCase().includes(text) &&
					!(item.documentation ?? "").toLowerCase().includes(text) &&
					!item.artifactRid.toLowerCase().includes(text)
				)
					return false;
				if (inputFilter) {
					if (
						inputFilter.objectTypeId &&
						!item.inputs.some(
							(inp) => inp.objectTypeId === inputFilter.objectTypeId,
						)
					)
						return false;
					if (
						inputFilter.type &&
						!item.inputs.some(
							(inp) =>
								inp.type?.toUpperCase() === inputFilter.type?.toUpperCase(),
						)
					)
						return false;
				}
				if (outputFilter) {
					if (
						outputFilter.objectTypeId &&
						!item.outputs.some(
							(out) => out.objectTypeId === outputFilter.objectTypeId,
						)
					)
						return false;
					if (
						outputFilter.type &&
						!item.outputs.some(
							(out) =>
								out.type?.toUpperCase() === outputFilter.type?.toUpperCase(),
						)
					)
						return false;
				}
				return true;
			});

			const limit = Number.isInteger(request.limit)
				? Math.max(0, Math.min(request.limit as number, 1000))
				: 100;
			const offset = extractPageToken(request, true);
			const page = matched.slice(offset, offset + limit);
			const nextToken =
				limit > 0 && offset + limit < matched.length
					? String(offset + limit)
					: null;
			return json({
				result: page.map((indexedArtifact) => ({
					indexedArtifact,
					highlights:
						text && indexedArtifact.name.toLowerCase().includes(text)
							? { name: [indexedArtifact.name] }
							: {},
				})),
				scrollId: nextToken,
				nextPageToken: nextToken,
				totalHits: matched.length,
			});
		}

		if (rest === "/compass/v0/aggregate-field") {
			const request = (await body()) ?? {};
			const searchQuery =
				(request.searchQuery as Record<string, unknown> | undefined) ??
				(request.query as Record<string, unknown> | undefined) ??
				{};
			const { found } = await filterCompassResources(searchQuery, true, await visibilityFor());
			const fields = Array.isArray(request.aggregateFields)
				? (request.aggregateFields as string[])
				: [];
			return json(
				fields.map((aggregateField) => {
					const statistics: Record<string, number> = {};
					for (const resource of found) {
						if (aggregateField === "RESOURCE_TYPE_FIELD") {
							const parts = resource.rid.split(".");
							const key = `${parts[1] ?? "compass"} ${parts[3] ?? resource.type}`;
							statistics[key] = (statistics[key] ?? 0) + 1;
						} else if (aggregateField === "TAGS_FIELD") {
							for (const tagRid of tagsOf(resource.rid))
								statistics[tagRid] = (statistics[tagRid] ?? 0) + 1;
						} else if (aggregateField === "COLLECTIONS_FIELD") {
							for (const colRid of collectionsOf(resource.rid))
								statistics[colRid] = (statistics[colRid] ?? 0) + 1;
						}
					}
					return { aggregateField, statistics };
				}),
			);
		}

		if (rest === "/compass/v0/aggregate-resource-type") {
			const request = (await body()) ?? {};
			const searchQuery =
				(request.searchQuery as Record<string, unknown> | undefined) ??
				(request.query as Record<string, unknown> | undefined) ??
				request;
			const { found } = await filterCompassResources(searchQuery, true, await visibilityFor());
			const statistics: Record<string, number> = {};
			for (const resource of found) {
				const parts = resource.rid.split(".");
				const key = `${parts[1] ?? "compass"} ${parts[3] ?? resource.type}`;
				statistics[key] = (statistics[key] ?? 0) + 1;
			}
			return json({ statistics });
		}

		if (rest === "/compass/v0/aggregate-filters") {
			const request = (await body()) ?? {};
			const searchQuery =
				(request.searchQuery as Record<string, unknown> | undefined) ??
				(request.query as Record<string, unknown> | undefined) ??
				{};
			const { found } = await filterCompassResources(searchQuery, true, await visibilityFor());
			const filters =
				(request.filters as Record<string, unknown> | undefined) ?? {};
			const statistics: Record<string, number> = {};
			for (const [key, f] of Object.entries(filters))
				statistics[key] = found.filter((r) => matches(r, f)).length;
			return json({ statistics });
		}

		if (rest === "/compass/v0/get-projects-by-namespace") {
			const request = (await body()) ?? {};
			const namespaceRids = Array.isArray(request.namespaceRids)
				? (request.namespaceRids as string[])
				: [ROOT_NAMESPACE_RID];
			const visible = await visibilityFor();
			const projectRids = resources
				.filter((r) => r.type === "compass-project" && !isTrashed(r) && visible(r.rid))
				.map((r) => r.rid);
			const projectsByNamespace: Record<string, string[]> = {};
			for (const ns of namespaceRids) projectsByNamespace[ns] = projectRids;
			return json({ projectsByNamespace });
		}

		if (rest === "/compass/v0/list-resources-with-path-prefix") {
			const request = (await body()) ?? {};
			const pathPrefix =
				typeof request.pathPrefix === "string"
					? request.pathPrefix
					: typeof request.path === "string"
						? request.path
						: "/";
			const visible = await visibilityFor();
			const matched = resources.filter((r) => visible(r.rid) && pathOf(r).startsWith(pathPrefix));
			return json({
				resources: matched.map((r) => indexedResourceOf(r).resource),
				rids: matched.map((r) => r.rid),
				nextPageToken: null,
			});
		}

		if (rest === "/compass/v2/search-and-get-rids") {
			const request = (await body()) ?? {};
			const query =
				(request.query as Record<string, unknown> | undefined) ?? request;
			const { found, text } = await filterCompassResources(query, false, await visibilityFor());
			sortCompassResources(found, request.sort ?? query.sort);
			const limit = Number.isInteger(request.limit)
				? Math.max(0, Math.min(request.limit as number, 1000))
				: 100;
			const offset = extractPageToken(request, false);
			const page = found.slice(offset, offset + limit);
			const nextToken =
				limit > 0 && offset + limit < found.length
					? String(offset + limit)
					: null;
			return json({
				results: page.map((resource) => ({
					resourceRid: resource.rid,
					highlights: highlightsFor(resource, text),
				})),
				nextPageToken: nextToken
					? {
							type: "searchAfterPageToken",
							searchAfterPageToken: nextToken,
						}
					: null,
				totalHits: found.length,
			});
		}

		const legacy = rest === "/compass/v0/search";
		if (!legacy && rest !== "/compass/v2/search") return undefined;
		const request = (await body()) ?? {};
		const query =
			(request.query as Record<string, unknown> | undefined) ?? request;
		const { found, text } = await filterCompassResources(query, legacy, await visibilityFor());
		const limit = Number.isInteger(request.limit)
			? Math.max(0, Math.min(request.limit as number, 1000))
			: 100;
		sortCompassResources(found, request.sort ?? query.sort);
		const offset = extractPageToken(request, legacy);
		const page = found.slice(offset, offset + limit);
		if (legacy) {
			const nextToken =
				limit > 0 && offset + limit < found.length
					? String(offset + limit)
					: null;
			return json({
				result: page.map((resource) => {
					const indexedResource = indexedResourceOf(resource);
					return {
						indexedResource,
						result: indexedResource.resource,
						highlights: highlightsFor(resource, text),
					};
				}),
				scrollId: nextToken,
				nextPageToken: nextToken,
				totalHits: found.length,
			});
		}

		const fetchFields = request.fetchFields;
		const nextToken =
			limit > 0 && offset + limit < found.length
				? {
						type: "searchAfterPageToken",
						searchAfterPageToken: String(offset + limit),
					}
				: null;
		if (fetchFields === "ALL" || fetchFields === "SEARCH_RESULTS")
			return json({
				results: {
					type: "searchResults",
					searchResults: page.map((resource) => ({
						result: indexedResourceOf(resource),
						highlights: highlightsFor(resource, text),
					})),
				},
				nextPageToken: nextToken,
				totalHits: found.length,
			});

		return json({
			results: {
				type: "resourceRidSearchResult",
				resourceRidSearchResult: page.map((resource) => ({
					resourceRid: resource.rid,
					highlights: highlightsFor(resource, text),
				})),
			},
			nextPageToken: nextToken,
			totalHits: found.length,
		});
	},
};

export default svc;
