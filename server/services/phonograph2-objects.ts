import { authorize, READ } from "../lib/access";
import { execute } from "../query/executor";
import { datasourcePlan, isMultiSource } from "../lib/object-datasources";
import {
	countRecords,
	csvRecords,
	findRecord,
	pageRecords,
	recordsNow,
	recordsOf,
} from "../lib/dataset-records";
import { derivedValues } from "../lib/geo";
import { storeCount, storeFind, storePage } from "../lib/object-store";
import {
	type Field,
	objectTypeDefs,
	resources,
	schemaOf,
	titleFieldOf,
	txnsOf,
} from "../lib/store";
import { json, type Service } from "../router";
import {
	operationsForResource,
	type PrincipalInfo,
	resolvePrincipal,
} from "./gatekeeper";

type Row = Record<string, string>;
type ObjectType = {
	id: string;
	rid: string;
	datasetRid: string;
	displayName: string;
	primaryKey: string;
	titleProperty?: string;
	fields: Field[];
};

const prefix = "/phonograph2/api/objects";
const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;
const objectRid = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;
const kinds: Record<string, string> = {
	INTEGER: "integer",
	LONG: "long",
	SHORT: "integer",
	DOUBLE: "double",
	FLOAT: "float",
	BOOLEAN: "boolean",
	DATE: "date",
	TIMESTAMP: "timestamp",
	DECIMAL: "decimal",
	STRING: "string",
};

export const objectTypes = () =>
	resources
		.filter((r) => r.type === "dataset")
		.flatMap((r): ObjectType[] => {
			const registered = objectTypeDefs.find((def) => def.datasetRid === r.rid);
			const fields = isMultiSource(registered) ? registered?.properties : schemaOf(r.rid)?.fields;
			if (!fields?.length) return [];
			const id = registered?.id ?? r.name;
			return [
				{
					id,
					rid: typeRid(id),
					datasetRid: r.rid,
					displayName: registered?.displayName ?? r.name,
					primaryKey: registered?.primaryKey ?? fields[0].name,
					titleProperty: titleFieldOf(
						fields,
						registered?.primaryKey ?? fields[0].name,
						registered?.titleProperty,
					),
					fields,
				},
			];
		});

const typeById = (id: string) =>
	objectTypes().find((t) => t.id === id || t.rid === id);

export const parseCsv = (text: string) => csvRecords(text);

export const rowsOf = (t: ObjectType) => recordsNow(t.datasetRid);

export const rowsOfAsync = async (t: ObjectType) => {
	const plan = datasourcePlan(t.id, t.primaryKey);
	if (!plan) return recordsOf(t.datasetRid);
	const result = await execute(plan, { maxRows: 0 });
	return result.rows.map((row) => Object.fromEntries(result.columns.map((column, index) => [column.name, row[index] == null ? "" : String(row[index])])));
};

export const cast = (f: Field, raw: string | undefined) => {
	const kind = kinds[f.type] ?? "string";
	if (raw === undefined || raw === "") return { type: "null", null: {} };
	if (["integer", "long", "short", "double", "float"].includes(kind)) {
		const n = Number(raw);
		if (!Number.isFinite(n)) return { type: "null", null: {} };
		return { type: kind, [kind]: kind === "long" ? raw : n };
	}
	if (kind === "boolean")
		return { type: "boolean", boolean: raw.toLowerCase() === "true" };
	return { type: kind, [kind]: raw };
};

const plain = (v: unknown): unknown => {
	if (v === null || typeof v !== "object") return v;
	const tagged = v as Record<string, unknown>;
	if (tagged.type === "null") return null;
	const value = tagged[String(tagged.type)];
	return value && typeof value === "object" && "value" in value
		? value.value
		: value;
};

export const toObject = (t: ObjectType, row: Row, only?: string[]) => {
	const fields = only
		? t.fields.filter(
				(f) =>
					only.includes(f.name) ||
					only.includes(`ri.ontology.main.property.${t.id}.${f.name}`),
			)
		: t.fields;
	const pkField = t.fields.find((f) => f.name === t.primaryKey) as Field;
	const pk = row[t.primaryKey] ?? "";
	return {
		rid: objectRid(t.id, pk),
		objectRid: objectRid(t.id, pk),
		objectTypeId: t.id,
		objectTypeRid: t.rid,
		title: (t.titleProperty && row[t.titleProperty]) || pk,
		version: txnsOf(t.datasetRid).filter(
			(transaction) => transaction.status === "COMMITTED",
		).length,
		primaryKey: { [t.primaryKey]: cast(pkField, pk) },
		properties: {
			...Object.fromEntries(
				fields
					.map((f) => [f.name, cast(f, row[f.name])] as const)
					.filter(([, value]) => value.type !== "null"),
			),
			...derivedValues(t.id, row),
		},
	};
};

type Located = { t: ObjectType; pk: string };

export const readableType = async (t: ObjectType) =>
	(await authorize(t.datasetRid, READ)).allowed;

const findObject = async (t: ObjectType, pk: string) => {
	if (!(await readableType(t))) return undefined;
	const stored = await storeFind(t, pk);
	const row = stored
		? stored.row
		: await findRecord(t.datasetRid, t.primaryKey, pk);
	return row ? { t, row } : undefined;
};

const locateRid = (rid: string): Located | undefined => {
	if (typeof rid !== "string") return undefined;
	const t = objectTypes().find((type) =>
		rid.startsWith(`ri.phonograph2-objects.main.object.${type.id}.`),
	);
	if (!t) return undefined;
	const pk = rid.slice(`ri.phonograph2-objects.main.object.${t.id}.`.length);
	try {
		return { t, pk: decodeURIComponent(pk) };
	} catch {
		return undefined;
	}
};

const resolveRid = async (rid: string) => {
	const at = locateRid(rid);
	return at ? findObject(at.t, at.pk) : undefined;
};

type Identifier =
	| string
	| {
			objectRid?: string;
			idBasedLocator?: Locator;
			objectLocator?: Locator;
			objectTypeId?: string;
			typeId?: string;
			primaryKeyValues?: Record<string, unknown>;
			primaryKey?: Record<string, unknown>;
	  }
	| null;
type Locator = {
	objectTypeId?: string;
	typeId?: string;
	primaryKeyValues?: Record<string, unknown>;
	primaryKey?: Record<string, unknown>;
};

const locateIdentifier = (value: unknown): Located | undefined => {
	const id = value as Identifier;
	if (typeof id === "string") return locateRid(id);
	if (id?.objectRid) return locateRid(id.objectRid);
	const loc = id?.idBasedLocator ?? id?.objectLocator ?? id;
	if (!loc) return undefined;
	const t = typeById(loc.objectTypeId ?? loc.typeId ?? "");
	if (!t) return undefined;
	const pkv = loc.primaryKeyValues ?? loc.primaryKey;
	const pk =
		pkv?.[t.primaryKey] ??
		pkv?.[`ri.ontology.main.property.${t.id}.${t.primaryKey}`];
	if (pk === undefined) return undefined;
	return { t, pk: String(plain(pk)) };
};

export const resolveIdentifier = async (value: unknown) => {
	const at = locateIdentifier(value);
	return at ? findObject(at.t, at.pk) : undefined;
};

const datasetForTarget = (target: unknown): ObjectType | undefined => {
	if (typeof target === "string") {
		const byType = typeById(target);
		if (byType) return byType;
		return locateRid(target)?.t;
	}
	if (!target || typeof target !== "object") return undefined;
	const item = target as Record<string, unknown>;
	const typeKey =
		item.objectTypeId ?? item.objectTypeRid ?? item.objectType ?? item.tableRid;
	if (typeof typeKey === "string") {
		const byType =
			typeById(typeKey) ??
			objectTypes().find(
				(t) => `ri.phonograph2-objects.main.table.${t.id}` === typeKey,
			);
		if (byType) return byType;
	}
	if (typeof item.datasetRid === "string")
		return objectTypes().find((t) => t.datasetRid === item.datasetRid);
	return locateIdentifier(target)?.t;
};

const canReadType = (
	t: ObjectType | undefined,
	principal: PrincipalInfo,
): boolean => {
	if (principal.disabled || !t) return false;
	return operationsForResource(t.datasetRid, principal, [
		"compass:view",
	]).includes("compass:view");
};

const canEditType = (
	t: ObjectType | undefined,
	principal: PrincipalInfo,
): boolean => {
	if (principal.disabled || !t) return false;
	return operationsForResource(t.datasetRid, principal, [
		"compass:edit",
	]).includes("compass:edit");
};

export const handleObjectPermission = async (
	sub: string,
	rawBody: unknown,
): Promise<Response> => {
	const principal = await resolvePrincipal();
	const payload =
		rawBody && typeof rawBody === "object"
			? (rawBody as Record<string, unknown>)
			: {};

	if (sub === "/bulk/check-edit") {
		const reqMap =
			payload.objectTypeCheckEditPermissionRequests &&
			typeof payload.objectTypeCheckEditPermissionRequests === "object"
				? (payload.objectTypeCheckEditPermissionRequests as Record<
						string,
						{ objectPrimaryKeys?: unknown[] }
					>)
				: {};
		const responses: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(reqMap)) {
			const t = typeById(key);
			const editable = canEditType(t, principal);
			const pks = Array.isArray(entry?.objectPrimaryKeys)
				? entry.objectPrimaryKeys
				: [];
			responses[key] = {
				authorizedPropertiesForEditing:
					editable && t ? t.fields.map((f) => f.name) : [],
				authorizedObjectTypeLevelOperations: editable ? ["CREATE_OBJECT"] : [],
				objectCheckEditPermissionResponses: pks.map((pk) => ({
					objectPrimaryKey: pk,
					authorizedObjectLevelOperations: editable
						? ["EDIT_OBJECT", "DELETE_OBJECT"]
						: [],
				})),
			};
		}
		return json({ objectTypeCheckEditPermissionResponses: responses });
	}

	if (sub.includes("bulk")) {
		const userIds = Array.isArray(payload.userIds)
			? payload.userIds.filter((id): id is string => typeof id === "string")
			: [];
		const items = Array.isArray(rawBody)
			? rawBody
			: Array.isArray(payload.requests)
				? payload.requests
				: Array.isArray(payload.objectRids)
					? payload.objectRids
					: Array.isArray(payload.objectTypes)
						? payload.objectTypes
						: Array.isArray(payload.objectTypeIds)
							? payload.objectTypeIds
							: [];
		const permissions: Record<string, boolean> = {};
		const results: Array<{
			target: unknown;
			allowed: boolean;
			hasPermission: boolean;
		}> = [];
		for (const item of items) {
			const t = datasetForTarget(item);
			const key =
				typeof item === "string"
					? item
					: String(
							(item as Record<string, unknown>)?.objectRid ??
								(item as Record<string, unknown>)?.objectTypeId ??
								(item as Record<string, unknown>)?.objectTypeRid ??
								t?.id ??
								"",
						);
			let allowed = canReadType(t, principal);
			if (allowed && userIds.length) {
				for (const uid of userIds) {
					const other = await resolvePrincipal(uid);
					if (!canReadType(t, other)) {
						allowed = false;
						break;
					}
				}
			}
			if (key) permissions[key] = allowed;
			results.push({ target: item, allowed, hasPermission: allowed });
		}
		const userPermissions: Record<string, Record<string, boolean>> = {};
		if (userIds.length) {
			for (const uid of userIds) {
				const other = await resolvePrincipal(uid);
				const map: Record<string, boolean> = {};
				for (const item of items) {
					const t = datasetForTarget(item);
					const key = typeof item === "string" ? item : (t?.id ?? "");
					if (key) map[key] = canReadType(t, other);
				}
				userPermissions[uid] = map;
			}
		}
		return json({
			results,
			permissions,
			...(userIds.length ? { userPermissions } : {}),
		});
	}

	const requiresEdit =
		sub.includes("edit") ||
		sub.includes("write") ||
		String(payload.operation ?? "")
			.toLowerCase()
			.includes("edit") ||
		String(payload.operation ?? "")
			.toLowerCase()
			.includes("write");
	const target =
		datasetForTarget(payload) ??
		(Array.isArray(payload.objectRids) && payload.objectRids.length
			? datasetForTarget(payload.objectRids[0])
			: undefined) ??
		(Array.isArray(payload.objectTypeIds) && payload.objectTypeIds.length
			? datasetForTarget(payload.objectTypeIds[0])
			: undefined);
	const allowed = target
		? requiresEdit
			? canEditType(target, principal)
			: canReadType(target, principal)
		: !principal.disabled &&
			(requiresEdit
				? objectTypes().some((t) => canEditType(t, principal))
				: objectTypes().some((t) => canReadType(t, principal)));
	return json({ hasPermission: allowed, allowed });
};

const selectedProps = (
	set:
		| {
				type?: string;
				selected?: {
					propertySelection?: {
						propertyId?: { propertyIds?: string[] };
						propertyIds?: string[];
					};
					propertyId?: { propertyIds?: string[] };
					propertyIds?: string[];
				};
		  }
		| undefined,
) => {
	if (set?.type !== "selected") return undefined;
	const sel = set.selected?.propertySelection ?? set.selected;
	return sel?.propertyId?.propertyIds ?? sel?.propertyIds;
};

const typeMeta = (t: ObjectType) => ({
	id: t.id,
	rid: t.rid,
	displayName: t.displayName,
	pluralDisplayName: t.displayName,
	primaryKey: t.primaryKey,
	titleProperty: t.titleProperty ?? t.primaryKey,
	datasetRid: t.datasetRid,
	properties: t.fields.map((f) => ({
		id: f.name,
		displayName: f.name,
		type: f.type,
		nullable: f.nullable,
	})),
});

const page = async (
	t: ObjectType,
	size: number,
	token: string | null,
) => {
	if (!(await readableType(t)))
		return { objects: [], nextPageToken: null, totalObjects: 0 };
	const start = Math.max(0, Math.floor(Number(token) || 0));
	const count = Math.min(1000, Math.max(1, Math.floor(size) || 100));
	const [total, rows] = await Promise.all([
		storeCount(t).then((n) => n ?? countRecords(t.datasetRid)),
		storePage(t, { offset: start, size: count }).then(
			(rows) =>
				rows ??
				pageRecords(t.datasetRid, {
					offset: start,
					size: count,
					key: t.primaryKey,
				}),
		),
	]);
	const end = start + count;
	return {
		objects: rows.map((r) => toObject(t, r)),
		nextPageToken: end < total ? String(end) : null,
		totalObjects: total,
	};
};

export const searchObjects = async (
	types: ObjectType[],
	query: string,
	offset: number,
	size: number,
	only?: string[],
) => {
	const readable = await Promise.all(types.map(readableType));
	types = types.filter((_, index) => readable[index]);
	const counts = await Promise.all(
		types.map(
			async (t) =>
				(await storeCount(t, query)) ??
				countRecords(t.datasetRid, { text: query }),
		),
	);
	const total = counts.reduce((a, b) => a + b, 0);
	const objects: ReturnType<typeof toObject>[] = [];
	let skip = offset;
	for (const [index, t] of types.entries()) {
		if (objects.length >= size) break;
		if (skip >= counts[index]) {
			skip -= counts[index];
			continue;
		}
		const rows =
			(await storePage(t, {
				offset: skip,
				size: size - objects.length,
				text: query,
			})) ??
			(await pageRecords(t.datasetRid, {
				offset: skip,
				size: size - objects.length,
				search: { text: query },
				key: t.primaryKey,
			}));
		skip = 0;
		objects.push(...rows.map((row) => toObject(t, row, only)));
	}
	return { objects, total };
};

const readerOf = () => {
	const decided = new Map<string, Promise<boolean>>();
	return (t: ObjectType | undefined) => {
		if (!t) return Promise.resolve(false);
		const known = decided.get(t.datasetRid);
		if (known) return known;
		const next = readableType(t);
		decided.set(t.datasetRid, next);
		return next;
	};
};

const readableTypes = async (canRead: ReturnType<typeof readerOf>) => {
	const types = objectTypes();
	const allowed = await Promise.all(types.map(canRead));
	return types.filter((_, index) => allowed[index]);
};

const svc: Service = {
	name: "phonograph2-objects",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		const canRead = readerOf();
		const readable = async <T extends { t: ObjectType } | undefined>(found: T) =>
			found && (await canRead(found.t)) ? found : undefined;
		const parts = rest.split("/").filter(Boolean).map(decodeURIComponent);
		const size = Math.min(
			Math.max(Number(url.searchParams.get("pageSize")) || 100, 1),
			1000,
		);

		if (method === "GET" && rest === "/types")
			return json((await readableTypes(canRead)).map(typeMeta));

		if (parts[0] === "types" && parts[1]) {
			const known = typeById(parts[1]);
			const t = (await canRead(known)) ? known : undefined;
			if (!t)
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Phonograph:ObjectTypeNotFound",
					},
					{ status: 404 },
				);
			if (parts.length === 2) return json(typeMeta(t));
			if (parts[2] !== "objects") return undefined;
			if (parts.length === 3) {
				const b = method === "GET" ? {} : ((await body()) ?? {});
				return json(
					await page(
						t,
						Number(b.pageSize) || size,
						b.pageToken ??
							url.searchParams.get("pagingToken") ??
							url.searchParams.get("pageToken"),
					),
				);
			}
			const found = await findObject(t, parts[3]);
			if (!found)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Phonograph:ObjectNotFound" },
					{ status: 404 },
				);
			const obj = toObject(t, found.row);
			if (parts.length === 4) return json(obj);
			if (parts[4] !== "properties") return undefined;
			if (parts.length === 5) return json(obj.properties);
			const value = obj.properties[parts[5]];
			if (!value)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Phonograph:PropertyNotFound" },
					{ status: 404 },
				);
			return json(value);
		}

		if ((method === "POST" || method === "PUT") && rest === "/load") {
			const b = (await body()) ?? {};
			const only = selectedProps(b.propertySet);
			const results = await Promise.all(
				(b.objectIdentifiers ?? []).map(async (id: unknown) => {
					const f = await readable(await resolveIdentifier(id));
					return f ? toObject(f.t, f.row, only) : null;
				}),
			);
			return json({ results });
		}

		if (
			method === "GET" &&
			parts[0] === "storage" &&
			parts[1] === "load" &&
			parts[2] === "objects" &&
			parts.length === 4 &&
			parts[3]
		) {
			const f = await readable(await resolveRid(parts[3]));
			if (!f)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "Phonograph:ObjectNotFound" },
					{ status: 404 },
				);
			return json(toObject(f.t, f.row));
		}

		if (method === "POST" && rest === "/storage/load/objects") {
			const b = await body();
			const rids: string[] = Array.isArray(b) ? b : (b?.objectRids ?? []);
			return json(
				Object.fromEntries(
					(
						await Promise.all(
							rids.map(async (rid) => [rid, await readable(await resolveRid(rid))] as const),
						)
					).flatMap(([rid, f]) => (f ? [[rid, toObject(f.t, f.row)]] : [])),
				),
			);
		}

		if (
			method === "GET" &&
			parts[0] === "storage" &&
			parts[1] === "load" &&
			parts[2] === "objectTypes" &&
			parts[3]
		) {
			const known = typeById(parts[3]);
			const t = (await canRead(known)) ? known : undefined;
			if (!t)
				return json({ objects: [], nextPageToken: null, totalObjects: 0 });
			return json(
				await page(
					t,
					size,
					url.searchParams.get("pagingToken") ??
						url.searchParams.get("pageToken"),
				),
			);
		}

		if (
			method === "POST" &&
			[
				"/storage/load/objectsByLocator",
				"/storage/load/objectsByLocators",
				"/storage/load/partial/objects",
				"/storage/load/partial/objectsByLocators",
			].includes(rest)
		) {
			const b = (await body()) ?? {};
			if (rest === "/storage/load/objectsByLocator") {
				const found = await readable(await resolveIdentifier(b));
				return found
					? json(toObject(found.t, found.row))
					: new Response(null, { status: 204 });
			}
			const ids = Array.isArray(b)
				? b
				: (b.objectIdentifiers ?? b.objectLocators ?? b.objectRids ?? []);
			const only = selectedProps(b.propertySet) ?? b.propertyIds;
			return json(
				Object.fromEntries(
					(
						await Promise.all(ids.map(async (id: unknown) => readable(await resolveIdentifier(id))))
					).flatMap((found) => {
						if (!found) return [];
						const object = toObject(found.t, found.row, only);
						return [[object.objectRid, object]];
					}),
				),
			);
		}

		if ((method === "POST" || method === "GET") && rest === "/search") {
			const b = method === "POST" ? ((await body()) ?? {}) : {};
			const typeIds =
				b.objectTypeIds ??
				b.objectTypeFilter?.objectTypes ??
				(b.objectTypeId ? [b.objectTypeId] : []);
			const query =
				b.query ??
				url.searchParams.get("query") ??
				url.searchParams.get("q") ??
				"";
			if (typeof query !== "string")
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Phonograph:UnsupportedSearchQuery",
					},
					{ status: 400 },
				);
			const searched = (await readableTypes(canRead)).filter(
				(t) =>
					!typeIds.length || typeIds.includes(t.id) || typeIds.includes(t.rid),
			);
			const offset = Math.max(
				0,
				Math.floor(
					Number(b.pageToken ?? url.searchParams.get("pageToken")) || 0,
				),
			);
			const limit = Math.min(
				1000,
				Math.max(1, Math.floor(Number(b.pageSize)) || size),
			);
			const { objects, total } = await searchObjects(
				searched,
				query,
				offset,
				limit,
				selectedProps(b.propertySet),
			);
			return json({
				objects,
				results: objects,
				totalObjects: total,
				totalResults: total,
				nextPageToken: offset + limit < total ? String(offset + limit) : null,
			});
		}

		if (rest.startsWith("/permission")) {
			return handleObjectPermission(
				rest.slice("/permission".length),
				await body(),
			);
		}

		if (rest.includes("/links") || rest.startsWith("/links")) {
			if (method === "GET") return json({ links: [], nextPageToken: null });
			return json({});
		}

		if (rest.includes("/events") || rest.startsWith("/events")) {
			return json({ events: [], nextPageToken: null });
		}

		if (
			rest.includes("/edits") ||
			rest.startsWith("/edits") ||
			rest.startsWith("/writeback")
		) {
			return json({});
		}

		if ((method === "POST" || method === "PUT") && parts[0] === "types") {
			return json({});
		}

		return undefined;
	},
};

export default svc;
