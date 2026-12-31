import { randomUUID } from "crypto";
import {
	type Field,
	linkTypeDefs,
	objectTypeDefs,
	resources,
	schemaOf,
} from "../lib/store";
import { type Ctx, json, type Service } from "../router";
import objectSets, {
	loadObjectRows,
	objectRidsOfDefinition,
	objectSetDefinitionOf,
	objectSetResultTypes,
	pageObjectSet,
} from "./object-set-service";

const prefix = "/api/v2/ontologies";
const ontologyRid = "ri.ontology.main.ontology.fossantir";
const objectRidPattern = /^ri\.phonograph2-objects\.main\.object\.([^.]+)\.(.+)$/;
const maxPageSize = 10_000;
const defaultPageSize = 1000;
const snapshotLimit = 200;
const snapshotTtlMs = 60 * 60 * 1000;

type Row = Record<string, string>;
type TypeInfo = {
	id: string;
	rid: string;
	primaryKey: string;
	fields: Field[];
};

class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly errorCode: string,
		readonly errorName: string,
		readonly parameters: Record<string, unknown> = {},
	) {
		super(errorName);
	}
}

const invalid = (message: string) =>
	new ApiError(400, "INVALID_ARGUMENT", "InvalidArgument", { message });
const notFound = (name: string, parameters: Record<string, unknown>) =>
	new ApiError(404, "NOT_FOUND", name, parameters);

const errorResponse = (error: ApiError) =>
	json(
		{
			errorCode: error.errorCode,
			errorName: error.errorName,
			errorInstanceId: randomUUID(),
			parameters: error.parameters,
		},
		{ status: error.status },
	);

const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;
const objectRid = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;

const typeInfo = (ref: unknown): TypeInfo | undefined => {
	if (typeof ref !== "string" || !ref) return undefined;
	const def = objectTypeDefs.find((item) => item.id === ref || item.rid === ref);
	if (def)
		return {
			id: def.id,
			rid: def.rid,
			primaryKey: def.primaryKey,
			fields: schemaOf(def.datasetRid)?.fields ?? def.properties,
		};
	const dataset = resources.find(
		(item) =>
			item.type === "dataset" && (item.name === ref || typeRid(item.name) === ref),
	);
	const fields = dataset ? schemaOf(dataset.rid)?.fields : undefined;
	if (!dataset || !fields?.length) return undefined;
	return {
		id: dataset.name,
		rid: typeRid(dataset.name),
		primaryKey: fields[0].name,
		fields,
	};
};

const parseRid = (rid: string) => {
	const match = objectRidPattern.exec(rid);
	if (!match) return undefined;
	const info = typeInfo(match[1]);
	return info ? { info, pk: decodeURIComponent(match[2]) } : undefined;
};

const numericTypes = new Set(["INTEGER", "SHORT", "DOUBLE", "FLOAT"]);

const toValue = (field: Field, raw: string | undefined) => {
	if (raw === undefined || raw === "") return undefined;
	if (numericTypes.has(field.type)) {
		const n = Number(raw);
		return Number.isNaN(n) ? undefined : n;
	}
	if (field.type === "BOOLEAN") return raw.toLowerCase() === "true";
	if (field.type === "TIMESTAMP") {
		const ms = Number.isNaN(Number(raw)) ? Date.parse(raw) : Number(raw);
		return Number.isNaN(ms) ? raw : new Date(ms).toISOString();
	}
	return raw;
};

const toObject = (
	rid: string,
	row: Row,
	select: string[] | undefined,
	excludeRid: boolean,
) => {
	const parsed = parseRid(rid);
	if (!parsed) return undefined;
	const { info } = parsed;
	const primary = info.fields.find((field) => field.name === info.primaryKey);
	const out: Record<string, unknown> = {};
	for (const field of info.fields) {
		if (select && !select.includes(field.name)) continue;
		const value = toValue(field, row[field.name]);
		if (value !== undefined) out[field.name] = value;
	}
	return {
		...out,
		...(excludeRid ? {} : { __rid: rid }),
		__apiName: info.id,
		__primaryKey: primary
			? toValue(primary, row[info.primaryKey])
			: row[info.primaryKey],
	};
};

const identifier = (rid: string) => {
	const parsed = parseRid(rid);
	if (!parsed) return undefined;
	const primary = parsed.info.fields.find(
		(field) => field.name === parsed.info.primaryKey,
	);
	return {
		__apiName: parsed.info.id,
		__primaryKey: primary ? toValue(primary, parsed.pk) : parsed.pk,
	};
};

const sameType = (ref: unknown, id: string) => typeInfo(ref)?.id === id;

const resolveLink = (name: unknown, sourceTypeIds: string[]) => {
	if (typeof name !== "string" || !name) throw invalid("link is required");
	const named = linkTypeDefs.filter(
		(def) =>
			def.id === name ||
			def.metadata.manyApiName === name ||
			def.metadata.oneApiName === name,
	);
	if (!named.length) throw notFound("LinkTypeNotFound", { linkType: name });
	const matching = named.filter(
		(def) =>
			def.id === name ||
			sourceTypeIds.some(
				(id) =>
					(def.metadata.manyApiName === name &&
						sameType(def.fromObjectType, id)) ||
					(def.metadata.oneApiName === name && sameType(def.toObjectType, id)),
			),
	);
	return matching[0] ?? (sourceTypeIds.length ? undefined : named[0]);
};

const textOf = (value: unknown) => String(value ?? "").toLowerCase();

const matches = (where: any, row: Row, info: TypeInfo): boolean => {
	if (!where || typeof where !== "object") throw invalid("where is invalid");
	const { type } = where;
	if (type === "and") return (where.value ?? []).every((w: any) => matches(w, row, info));
	if (type === "or") return (where.value ?? []).some((w: any) => matches(w, row, info));
	if (type === "not") return !matches(where.value, row, info);
	const field = info.fields.find((f) => f.name === where.field);
	const raw = field ? row[field.name] : undefined;
	const present = raw !== undefined && raw !== "";
	if (type === "isNull") return where.value === false ? present : !present;
	if (!field || !present) return false;
	const numeric = numericTypes.has(field.type);
	const left: string | number = numeric ? Number(raw) : raw;
	const right = (value: unknown) => (numeric ? Number(value) : String(value));
	if (type === "eq") return left === right(where.value);
	if (type === "in") return (where.value ?? []).some((v: unknown) => left === right(v));
	if (type === "gt") return left > right(where.value);
	if (type === "gte") return left >= right(where.value);
	if (type === "lt") return left < right(where.value);
	if (type === "lte") return left <= right(where.value);
	const haystack = textOf(raw);
	const needle = textOf(where.value);
	const terms = needle.split(/\s+/).filter(Boolean);
	if (type === "startsWith") return haystack.startsWith(needle);
	if (type === "contains" || type === "containsAllTermsInOrder")
		return haystack.includes(needle);
	if (type === "containsAnyTerm") return terms.some((t) => haystack.includes(t));
	if (type === "containsAllTerms") return terms.every((t) => haystack.includes(t));
	if (type === "containsAllTermsInOrderPrefixLastTerm")
		return haystack.includes(needle);
	throw invalid(`unsupported where type ${String(type)}`);
};

const needsFallback = (where: any): boolean =>
	where?.type === "startsWith" ||
	(["and", "or"].includes(where?.type) && (where.value ?? []).some(needsFallback)) ||
	(where?.type === "not" && needsFallback(where.value));

const phrase = (field: unknown, text: string) => ({
	type: "phrase",
	phrase: {
		phrase: text,
		propertySet:
			typeof field === "string" && field !== "*"
				? { selected: { propertyIds: [field] } }
				: { type: "allProperties" },
	},
});

const toFilter = (where: any): any => {
	if (!where || typeof where !== "object" || typeof where.type !== "string")
		throw invalid("where is invalid");
	const { type, field, value } = where;
	if (type === "and" || type === "or") {
		if (!Array.isArray(value)) throw invalid(`${type} requires a value array`);
		return { type, [type]: { filters: value.map(toFilter) } };
	}
	if (type === "not") return { type: "not", not: { filter: toFilter(value) } };
	if (type === "isNull") {
		const present = {
			type: "hasProperty",
			hasProperty: { propertyId: field },
		};
		return value === false ? present : { type: "not", not: { filter: present } };
	}
	if (type === "eq" || type === "in") {
		const terms = type === "eq" ? [value] : value;
		if (typeof field !== "string" || !Array.isArray(terms))
			throw invalid(`${type} requires a field and value`);
		return { type: "exactMatch", exactMatch: { propertyId: field, terms } };
	}
	if (["gt", "gte", "lt", "lte"].includes(type)) {
		if (typeof field !== "string") throw invalid(`${type} requires a field`);
		return { type: "range", range: { propertyId: field, [type]: value } };
	}
	const text = String(value ?? "");
	const words = text.split(/\s+/).filter(Boolean);
	if (type === "contains" || type === "containsAllTermsInOrder")
		return phrase(field, text);
	if (type === "containsAnyTerm")
		return { type: "or", or: { filters: words.map((w) => phrase(field, w)) } };
	if (type === "containsAllTerms")
		return { type: "and", and: { filters: words.map((w) => phrase(field, w)) } };
	if (type === "containsAllTermsInOrderPrefixLastTerm")
		return {
			type: "prefixOnLastToken",
			prefixOnLastToken: { propertyId: field, query: text },
		};
	throw invalid(`unsupported where type ${String(type)}`);
};

const translate = async (set: any, depth = 0): Promise<any> => {
	if (depth > 64) throw invalid("objectSet is nested too deeply");
	if (!set || typeof set !== "object" || typeof set.type !== "string")
		throw invalid("objectSet is invalid");
	const next = (child: unknown) => translate(child, depth + 1);
	switch (set.type) {
		case "base": {
			const info = typeInfo(set.objectType);
			if (!info) throw notFound("ObjectTypeNotFound", { objectType: set.objectType });
			return { type: "base", base: { objectTypeId: info.id } };
		}
		case "reference": {
			if (typeof set.reference !== "string" || !objectSetDefinitionOf(set.reference))
				throw notFound("ObjectSetNotFound", { objectSet: set.reference });
			return { type: "reference", reference: set.reference };
		}
		case "static": {
			if (!Array.isArray(set.objects)) throw invalid("static requires objects");
			const objectRids = set.objects.map((item: unknown) => {
				if (typeof item === "string" && objectRidPattern.test(item)) return item;
				const info = typeInfo(set.objectType);
				if (!info || (typeof item !== "string" && typeof item !== "number"))
					throw invalid("static objects must be object rids");
				return objectRid(info.id, String(item));
			});
			return { type: "static", static: { objectRids } };
		}
		case "union":
		case "intersect":
		case "subtract": {
			if (!Array.isArray(set.objectSets) || !set.objectSets.length)
				throw invalid(`${set.type} requires objectSets`);
			const objectSets = await Promise.all(set.objectSets.map(next));
			return { type: set.type, [set.type]: { objectSets } };
		}
		case "filter": {
			const inner = await next(set.objectSet);
			if (!needsFallback(set.where))
				return {
					type: "filtered",
					filtered: { objectSet: inner, filter: toFilter(set.where) },
				};
			const rids = await objectRidsOfDefinition(inner);
			const rows = await loadObjectRows(rids);
			const kept = rids.filter((rid) => {
				const row = rows.get(rid);
				const parsed = parseRid(rid);
				return row && parsed ? matches(set.where, row, parsed.info) : false;
			});
			return { type: "static", static: { objectRids: kept } };
		}
		case "searchAround": {
			const inner = await next(set.objectSet);
			const sources = objectSetResultTypes(inner).map((item) => item.id);
			const link = resolveLink(set.link, sources);
			if (!link) throw notFound("LinkTypeNotFound", { linkType: set.link });
			return {
				type: "searchAround",
				searchAround: { objectSet: inner, linkTypeRid: link.id },
			};
		}
		case "interfaceBase":
			return {
				type: "interfaceBase",
				interfaceBase: { interfaceTypeRid: set.interfaceType },
			};
		default:
			throw invalid(`unsupported objectSet type ${set.type}`);
	}
};

export const internalObjectSet = async (
	set: { type?: string; [key: string]: unknown } | undefined,
): Promise<{ set: unknown } | { error: Response }> => {
	if (set?.type && set.type !== "reference" && set[set.type] !== undefined)
		return { set };
	try {
		return { set: await translate(set) };
	} catch (error) {
		if (error instanceof ApiError) return { error: errorResponse(error) };
		throw error;
	}
};

type Snapshot = { rids: string[]; createdAt: number };
const snapshots = new Map<string, Snapshot>();

const keepSnapshot = (rids: string[]) => {
	const now = Date.now();
	for (const [id, entry] of snapshots)
		if (now - entry.createdAt > snapshotTtlMs) snapshots.delete(id);
	while (snapshots.size >= snapshotLimit) {
		const oldest = snapshots.keys().next().value;
		if (oldest === undefined) break;
		snapshots.delete(oldest);
	}
	const id = randomUUID();
	snapshots.set(id, { rids, createdAt: now });
	return id;
};

const encodeToken = (offset: number, snapshot?: string) =>
	Buffer.from(JSON.stringify({ o: offset, s: snapshot })).toString("base64url");

const decodeToken = (token: unknown) => {
	if (token === undefined || token === null || token === "") return undefined;
	const fail = () =>
		new ApiError(400, "INVALID_ARGUMENT", "InvalidPageToken", {
			pageToken: token,
		});
	if (typeof token !== "string") throw fail();
	try {
		const parsed = JSON.parse(Buffer.from(token, "base64url").toString());
		if (!Number.isInteger(parsed?.o) || parsed.o < 0) throw fail();
		if (parsed.s !== undefined && typeof parsed.s !== "string") throw fail();
		return { offset: parsed.o as number, snapshot: parsed.s as string | undefined };
	} catch {
		throw fail();
	}
};

const pageSizeOf = (value: unknown) => {
	if (value === undefined || value === null) return defaultPageSize;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 1) throw invalid("pageSize must be a positive integer");
	return Math.min(n, maxPageSize);
};

const sortOf = (orderBy: any) =>
	(Array.isArray(orderBy?.fields) ? orderBy.fields : []).map((item: any) => ({
		propertyId: item?.field,
		sortOrder: item?.direction === "desc" ? "DESCENDING" : "ASCENDING",
	}));

const selectOf = (body: any): string[] | undefined => {
	const names = Array.isArray(body.selectV2)
		? body.selectV2.map((item: any) => item?.property)
		: body.select;
	return Array.isArray(names) && names.length
		? names.filter((name: unknown): name is string => typeof name === "string")
		: undefined;
};

const loadPage = async (internal: any, body: any) => {
	const size = pageSizeOf(body.pageSize);
	const token = decodeToken(body.pageToken);
	const sort = sortOf(body.orderBy);
	const offset = token?.offset ?? 0;
	let rids: string[];
	let total: number;
	let next: string | undefined;
	if (body.snapshot === true || token?.snapshot) {
		let id = token?.snapshot;
		let snapshot = id ? snapshots.get(id) : undefined;
		if (token?.snapshot && !snapshot)
			throw new ApiError(400, "INVALID_ARGUMENT", "InvalidPageToken", {
				pageToken: body.pageToken,
			});
		if (!snapshot) {
			const page = await pageObjectSet(internal, sort, maxPageSize, null);
			id = keepSnapshot(page.rids);
			snapshot = snapshots.get(id) as Snapshot;
		}
		rids = snapshot.rids.slice(offset, offset + size);
		total = snapshot.rids.length;
		next =
			offset + size < total ? encodeToken(offset + size, id) : undefined;
	} else {
		const page = await pageObjectSet(internal, sort, size, String(offset));
		rids = page.rids;
		total = page.total;
		next = page.next ? encodeToken(Number(page.next)) : undefined;
	}
	const rows = await loadObjectRows(rids);
	const select = selectOf(body);
	const data = rids.flatMap((rid) => {
		const row = rows.get(rid);
		const object = row ? toObject(rid, row, select, body.excludeRid === true) : undefined;
		return object ? [object] : [];
	});
	return {
		data,
		...(next ? { nextPageToken: next } : {}),
		totalCount: String(total),
	};
};

const withTypes = (inner: any, names: unknown) => {
	if (!Array.isArray(names) || !names.length) return inner;
	const bases = names.map((name) => {
		const info = typeInfo(name);
		if (!info) throw notFound("ObjectTypeNotFound", { objectType: name });
		return { type: "base", base: { objectTypeId: info.id } };
	});
	return {
		type: "intersect",
		intersect: {
			objectSets: [inner, { type: "union", union: { objectSets: bases } }],
		},
	};
};

const loadLinks = async (body: any) => {
	if (!Array.isArray(body.links) || !body.links.length)
		throw invalid("links is required");
	const inner = await translate(body.objectSet);
	for (const name of body.links)
		if (!resolveLink(name, []))
			throw notFound("LinkTypeNotFound", { linkType: name });
	const token = decodeToken(body.pageToken);
	const offset = token?.offset ?? 0;
	const page = await pageObjectSet(inner, [], defaultPageSize, String(offset));
	const data = await Promise.all(
		page.rids.map(async (rid) => {
			const sourceType = parseRid(rid)?.info.id;
			const linkedObjects: unknown[] = [];
			for (const name of body.links) {
				const link = resolveLink(name, sourceType ? [sourceType] : []);
				if (!link) continue;
				const targets = await objectRidsOfDefinition({
					type: "searchAround",
					searchAround: {
						objectSet: { type: "static", static: { objectRids: [rid] } },
						linkTypeRid: link.id,
					},
				});
				for (const target of targets) {
					const targetObject = identifier(target);
					if (targetObject)
						linkedObjects.push({ linkType: name, targetObject });
				}
			}
			return { sourceObject: identifier(rid), linkedObjects };
		}),
	);
	return {
		data,
		...(page.next ? { nextPageToken: encodeToken(Number(page.next)) } : {}),
	};
};

const ontologyKnown = (ont: string) =>
	[ontologyRid, "fossantir", "default"].includes(decodeURIComponent(ont));

const createTemporary = async (internal: any) => {
	const url = new URL("http://localhost/object-set-service/api/objectSets/temporary");
	const response = await objectSets.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ objectSet: internal }),
	});
	const created = (await response?.json()) as { objectSetRid: string };
	return { objectSet: created.objectSetRid };
};

export const ontologyV2ObjectSets: Service = {
	name: "ontology-v2-object-sets",
	prefix,
	async handle(ctx: Ctx) {
		const [ont, section, action, ...extra] = ctx.path
			.slice(prefix.length + 1)
			.split("/");
		if (section !== "objectSets" || extra.length || ctx.method !== "POST")
			return undefined;
		if (
			![
				"loadObjects",
				"loadObjectsMultipleObjectTypes",
				"loadObjectsOrInterfaces",
				"loadLinks",
				"createTemporary",
			].includes(action)
		)
			return undefined;
		try {
			if (!ontologyKnown(ont)) throw notFound("OntologyNotFound", { ontology: ont });
			const body = (await ctx.body()) ?? {};
			if (action === "loadLinks") return json(await loadLinks(body));
			const internal = await translate(body.objectSet);
			if (action === "createTemporary")
				return json(await createTemporary(internal));
			if (action === "loadObjectsOrInterfaces")
				return json(
					await loadPage(withTypes(internal, body.selectedObjectTypes), body),
				);
			const page = await loadPage(internal, body);
			if (action === "loadObjectsMultipleObjectTypes")
				return json({ ...page, interfaceToObjectTypeMappings: {} });
			return json(page);
		} catch (error) {
			if (error instanceof ApiError) return errorResponse(error);
			throw error;
		}
	},
};

export default ontologyV2ObjectSets;
