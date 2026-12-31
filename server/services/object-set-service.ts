import { randomUUID } from "crypto";
import { kvGet, kvSet, kvWriter, transaction, pg } from "../db";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { safeRegexTest } from "../lib/safe-regex";
import { isMultiSource } from "../lib/object-datasources";
import { pathOf } from "./compass";
import { derivedValues } from "../lib/geo";
import {
	noteFilteredColumns,
	objectScan,
	textFieldsOf,
	warmObjectStore,
} from "../lib/object-store";
import {
	interfaceLinkImplementations,
	objectTraits,
	objectTypesByInterface,
} from "../lib/ontology-changes";
import {
	byRid,
	type Field,
	linkTypeDefs,
	now,
	scheduleFlush,
	objectTypeDefs,
	resources,
	schemaOf,
	titleFieldOf,
} from "../lib/store";
import type { ResultSet } from "../query/connections";
import { execute } from "../query/executor";
import {
	and,
	col,
	type Expr,
	filter,
	lit,
	not,
	or,
	type TimeUnit,
} from "../query/plan";
import { json, type Service } from "../router";

const prefix = "/object-set-service/api";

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
type Resolved = { t: ObjectType; row: Row };
type Value = { type: string } & Record<string, unknown>;

const typeRid = (id: string) => `ri.ontology.main.object-type.${id}`;
const objectRid = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;
const tempRid = () => `ri.object-set.main.temporary-object-set.${randomUUID()}`;
const materializedRid = () => `ri.object-set.main.object-set.${randomUUID()}`;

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

const numeric = new Set([
	"integer",
	"long",
	"short",
	"double",
	"float",
	"decimal",
]);

const cast = (f: Field, raw: string | undefined): Value => {
	const kind = kinds[f.type] ?? "string";
	if (raw === undefined || raw === "") return { type: "null", null: {} };
	if (numeric.has(kind)) {
		const n = Number(raw);
		if (Number.isNaN(n)) return { type: "null", null: {} };
		return { type: kind, [kind]: kind === "long" ? String(n) : n };
	}
	if (kind === "timestamp") {
		const value = Number.isNaN(Number(raw)) ? Date.parse(raw) : Number(raw);
		return Number.isNaN(value)
			? { type: "null", null: {} }
			: { type: "timestamp", timestamp: String(value) };
	}
	if (kind === "boolean")
		return { type: "boolean", boolean: raw.toLowerCase() === "true" };
	return { type: kind, [kind]: raw };
};

const plain = (v: Value | undefined) =>
	!v || v.type === "null" ? null : v[v.type];
const propertyRid = (typeId: string, field: string) =>
	`ri.ontology.main.property.${typeId}.${field}`;

const mappedProperty = (t: ObjectType, propertyId: unknown) => {
	if (typeof propertyId !== "string") return undefined;
	const traits = objectTraits(t.id);
	for (const [name, sharedRid] of Object.entries(traits?.sharedProperties ?? {}))
		if (propertyId === sharedRid) return name;
	for (const item of traits?.interfaces ?? []) {
		const mapped = item.properties[propertyId];
		if (mapped) return mapped;
	}
	return undefined;
};

const matchesProperty = (t: ObjectType, field: Field, propertyId: string) =>
	field.name === propertyId ||
	propertyRid(t.id, field.name) === propertyId ||
	mappedProperty(t, propertyId) === field.name;

const toObject = (t: ObjectType, row: Row, only?: string[]) => {
	const pr = (field: string) => propertyRid(t.id, field);
	const fields = only
		? t.fields.filter((f) => only.some((id) => matchesProperty(t, f, id)))
		: t.fields;
	const pkField = t.fields.find((f) => f.name === t.primaryKey) as Field;
	const pk = row[t.primaryKey] ?? "";
	const rid = objectRid(t.id, pk);
	return {
		rid,
		objectRid: rid,
		objectTypeId: t.id,
		objectTypeRid: t.rid,
		title: (t.titleProperty && row[t.titleProperty]) || pk,
		version: { v1: "00000000-0000-0000-0000-000000000001" },
		primaryKey: { [pr(t.primaryKey)]: cast(pkField, pk) },
		properties: {
			...Object.fromEntries(
				fields
					.map((f) => [pr(f.name), cast(f, row[f.name])] as const)
					.filter(([, value]) => value.type !== "null"),
			),
			...Object.fromEntries(
				Object.entries(derivedValues(t.id, row)).map(([name, value]) => [
					pr(name),
					value,
				]),
			),
		},
	};
};
const temporarySets = new Map<string, unknown>(Object.entries((await kvGet<Record<string, unknown>>("object-set-service", "temporarySets")) ?? {}));
const saveTemporarySets = kvWriter("object-set-service", "temporarySets", () => Object.fromEntries(temporarySets));
const setOwners = new Map<string, string>(Object.entries((await kvGet<Record<string, string>>("object-set-service", "owners")) ?? {}));
const saveSetOwners = kvWriter("object-set-service", "owners", () => Object.fromEntries(setOwners));
const storeSet = async (rid: string, objectSet: unknown) => {
	temporarySets.set(rid, objectSet);
	setOwners.set(rid, currentUser().id);
	await Promise.all([saveTemporarySets(), saveSetOwners()]);
};
const versionDefinitions = "object-set-service:version-definitions";
for (const { key, value } of await pg`select key, value from kv where namespace = ${versionDefinitions}`) temporarySets.set(key, value);


const termSet = (filter: any) => {
	const inner =
		(filter?.exactMatch ?? filter?.phrase ?? filter?.terms)
			? filter
			: filter?.[filter?.type];
	const terms = inner?.terms ?? filter?.exactMatch?.terms ?? filter?.terms;
	return Array.isArray(terms)
		? terms.map((x: unknown) =>
				String(typeof x === "object" ? plain(x as Value) : x),
			)
		: undefined;
};

const selectedProps = (set: any): string[] | undefined => {
	if (!set || set.type === "allProperties") return undefined;
	const sel = set.selected?.propertySelection ?? set.selected;
	const ids =
		sel?.propertyId?.propertyIds ?? sel?.propertyIds ?? sel?.properties;
	return Array.isArray(ids) && ids.length
		? ids.map((x: any) => x?.propertyId ?? x)
		: undefined;
};

const objectTypes = (): ObjectType[] => {
	const registered = objectTypeDefs.map((def) => ({
		id: def.id,
		rid: def.rid,
		datasetRid: def.datasetRid,
		displayName: def.displayName ?? def.id,
		primaryKey: def.primaryKey,
		titleProperty: titleFieldOf(
			(isMultiSource(def) ? undefined : schemaOf(def.datasetRid)?.fields) ?? def.properties,
			def.primaryKey,
			def.titleProperty,
		),
		fields: (isMultiSource(def) ? undefined : schemaOf(def.datasetRid)?.fields) ?? def.properties,
	}));
	const backing = new Set(registered.map((t) => t.datasetRid));
	return [
		...resources
			.filter((r) => r.type === "dataset" && !backing.has(r.rid))
			.flatMap((r): ObjectType[] => {
				const fields = schemaOf(r.rid)?.fields;
				if (!fields?.length) return [];
				return [
					{
						id: r.name,
						rid: typeRid(r.name),
						datasetRid: r.rid,
						displayName: r.name,
						primaryKey: fields[0].name,
						titleProperty: titleFieldOf(fields, fields[0].name),
						fields,
					},
				];
			}),
		...registered,
	];
};

export const warmObjectTypes = () => warmObjectStore(objectTypes());

const typeById = (id: string | undefined) =>
	id
		? objectTypes().find(
				(t) => t.id === id || t.rid === id || t.datasetRid === id,
			)
		: undefined;

type LinkSpec = {
	id: string;
	oneSide: string;
	oneKey: string;
	manySide: string;
	manyKey: string;
};

const linkSpecs = (): LinkSpec[] =>
	linkTypeDefs.map((def) => ({
		id: def.id,
		oneSide: def.fromObjectType,
		oneKey: def.fromKey,
		manySide: def.toObjectType,
		manyKey: def.toKey,
	}));

const linkRid = (id: string) => `ri.ontology.main.link-type.${id}`;

const findLink = (id: string | undefined) =>
	linkSpecs().find((item) => item.id === id || linkRid(item.id) === id);

const resolvedLink = (spec: LinkSpec) => {
	const one = typeById(spec.oneSide);
	const many = typeById(spec.manySide);
	if (
		!one ||
		!many ||
		!one.fields.some((field) => field.name === spec.oneKey) ||
		!many.fields.some((field) => field.name === spec.manyKey)
	)
		return undefined;
	return { one, many };
};

export const linkKeys = (link: string, fromType: string, toType: string) => {
	const spec = findLink(link);
	const resolved = spec && resolvedLink(spec);
	const to = typeById(toType)?.id;
	if (!spec || !resolved || !to) return undefined;
	if (resolved.one.id === fromType && resolved.many.id === to) return { from: spec.oneKey, to: spec.manyKey };
	if (resolved.many.id === fromType && resolved.one.id === to) return { from: spec.manyKey, to: spec.oneKey };
	return undefined;
};

const fieldOf = (t: ObjectType, propertyId: unknown) => {
	const mapped = mappedProperty(t, propertyId);
	return t.fields.find(
		(f) =>
			f.name === propertyId ||
			propertyRid(t.id, f.name) === propertyId ||
			f.name === mapped,
	);
};

const literal = (f: Field, raw: unknown) => {
	const kind = kinds[f.type] ?? "string";
	if (numeric.has(kind)) {
		const n = Number(raw);
		return Number.isNaN(n) ? undefined : n;
	}
	if (kind === "boolean") return String(raw).toLowerCase() === "true";
	return String(raw);
};

const toText = (value: unknown, f?: Field) => {
	if (value === null || value === undefined) return "";
	const text = String(value);
	if (
		f &&
		kinds[f.type] === "timestamp" &&
		/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(text)
	)
		return `${text.replace(" ", "T")}Z`;
	return text;
};

const rowsFrom = (t: ObjectType, result: ResultSet): Row[] =>
	result.rows.map((values) =>
		Object.fromEntries(
			result.columns.map((c, i) => [
				c.name,
				toText(values[i], fieldOf(t, c.name)),
			]),
		),
	);

const filterExpr = (t: ObjectType, filter: any): Expr => {
	if (!filter) return { op: "true" };
	const type = filter.type;
	if (type === "phrase") {
		const phrase = String(filter.phrase?.phrase ?? "").trim();
		if (!phrase) return { op: "true" };
		const propertyIds = selectedProps(filter.phrase?.propertySet);
		return or(
			...(propertyIds ? t.fields : textFieldsOf(t))
				.filter(
					(f) =>
						!propertyIds ||
						propertyIds.includes(f.name) ||
						propertyIds.includes(`ri.ontology.main.property.${t.id}.${f.name}`),
				)
				.map(
					(f): Expr => ({ op: "contains", arg: col(f.name), value: phrase }),
				),
		);
	}
	if (type === "not") return not(filterExpr(t, filter.not?.filter));
	if (type === "hasProperty") {
		const spec = filter.hasProperty;
		const field = fieldOf(
			t,
			spec?.propertyId ?? spec?.propertyIdentifier?.propertyId,
		);
		if (!field) return { op: "false" };
		return numeric.has(kinds[field.type] ?? "string")
			? not({ op: "isNull", arg: col(field.name) })
			: { op: "notEmpty", arg: col(field.name) };
	}
	if (type === "and")
		return and(
			...(filter.and?.filters ?? []).map((f: any) => filterExpr(t, f)),
		);
	if (type === "or")
		return or(...(filter.or?.filters ?? []).map((f: any) => filterExpr(t, f)));
	if (type === "multiMatch") {
		const words = String(filter.multiMatch?.query ?? "")
			.split(/\s+/)
			.filter(Boolean);
		if (!words.length) return { op: "true" };
		return {
			op: "textSearch",
			args: textFieldsOf(t).map((f) => col(f.name)),
			terms: words,
		};
	}
	const spec = filter.exactMatch ?? filter.terms ?? filter[type];
	const propId: string | undefined =
		spec?.propertyIdentifier?.propertyTypeRid ??
		spec?.propertyIdentifier?.propertyId ??
		spec?.propertyId?.propertyId ??
		spec?.propertyId ??
		filter.exactMatch?.propertyId;
	if (!propId) return { op: "true" };
	const field = fieldOf(t, propId);
	if (!field) return { op: "true" };
	if (type === "prefixOnLastToken") {
		const query = String(spec.query ?? "")
			.split(/\s+/)
			.filter(Boolean);
		return and(
			...query.map(
				(term, index): Expr =>
					index === query.length - 1
						? or(
								{ op: "startsWith", arg: col(field.name), value: term },
								{ op: "contains", arg: col(field.name), value: ` ${term}` },
							)
						: { op: "contains", arg: col(field.name), value: term },
			),
		);
	}
	if (type === "range") {
		const bounds = (["gt", "gte", "lt", "lte"] as const).flatMap(
			(op): Expr[] => {
				const raw = spec?.[op];
				if (raw === undefined || raw === null) return [];
				const value = literal(
					field,
					typeof raw === "object" ? plain(raw) : raw,
				);
				return value === undefined
					? []
					: [{ op, left: col(field.name), right: lit(value) }];
			},
		);
		return and(...bounds);
	}
	const terms = termSet(filter);
	if (!terms) return { op: "true" };
	return {
		op: "in",
		arg: col(field.name),
		values: terms
			.map((term: string) => literal(field, term))
			.filter((v: unknown): v is string | number | boolean => v !== undefined),
	};
};

type TypeSet = Map<string, Expr>;

const merge = (target: TypeSet, id: string, expr: Expr) =>
	target.set(id, target.has(id) ? or(target.get(id) as Expr, expr) : expr);

const hopLink = (
	out: TypeSet,
	from: ObjectType,
	fromKey: string,
	to: ObjectType,
	toKey: string,
	expr: Expr,
) =>
	merge(out, to.id, {
		op: "inPlan",
		arg: col(toKey),
		plan: {
			kind: "project",
			input: filter(
				objectScan(from),
				and(expr, { op: "notEmpty", arg: col(fromKey) }),
			),
			columns: [{ name: fromKey, expr: col(fromKey) }],
		},
	});

const linkSideOf = (side: any): "ONE" | "MANY" | undefined => {
	const value =
		side?.oneToManyLinkTypeSide ??
		side?.manyToManyLinkTypeSide ??
		side?.intermediaryLinkTypeSide ??
		side;
	if (value === "ONE_SIDE" || value === "A_SIDE" || value === "SOURCE")
		return "ONE";
	if (value === "MANY_SIDE" || value === "B_SIDE" || value === "TARGET")
		return "MANY";
	return undefined;
};

const implementersOf = (interfaceTypeRid: unknown) =>
	typeof interfaceTypeRid === "string"
		? (objectTypesByInterface()[interfaceTypeRid] ?? []).flatMap((rid) => {
				const t = typeById(rid);
				return t ? [t.id] : [];
			})
		: [];

const everything = (): TypeSet =>
	new Map(objectTypes().map((t) => [t.id, { op: "true" } as Expr]));

const compile = (objectSet: any, seen = new Set<string>()): TypeSet => {
	if (!objectSet) return everything();
	const type = objectSet.type;
	const body = objectSet[type];
	if (type === "base") {
		const t = typeById(body?.objectTypeId ?? body?.objectTypeRid ?? body);
		return t ? new Map([[t.id, { op: "true" }]]) : new Map();
	}
	if (type === "static" || type === "staticV2") {
		const rids: string[] =
			body?.objectRids ??
			(body?.objectIdentifiers ?? [])
				.map((o: any) => o?.objectRid ?? o?.rid ?? o?.objectLocator)
				.filter((x: unknown): x is string => typeof x === "string");
		const keys = new Map<string, (string | number | boolean)[]>();
		for (const rid of rids) {
			const parsed = parseRid(rid);
			if (!parsed) continue;
			const pkField = fieldOf(parsed.t, parsed.t.primaryKey);
			const value = pkField ? literal(pkField, parsed.pk) : undefined;
			if (value === undefined) continue;
			keys.set(parsed.t.id, [...(keys.get(parsed.t.id) ?? []), value]);
		}
		return new Map(
			[...keys].map(([id, values]) => [
				id,
				{
					op: "in",
					arg: col((typeById(id) as ObjectType).primaryKey),
					values,
				} as Expr,
			]),
		);
	}
	if (
		type === "objectSetRid" ||
		type === "reference" ||
		type === "referenced"
	) {
		const rid =
			body?.objectSetRid ?? (typeof body === "string" ? body : body?.reference);
		if (!rid || seen.has(rid)) return new Map();
		return compile(temporarySets.get(rid), new Set([...seen, rid]));
	}
	if (type === "filtered") {
		const base = compile(body?.objectSet, seen);
		return new Map(
			[...base].map(([id, expr]) => [
				id,
				and(expr, filterExpr(typeById(id) as ObjectType, body?.filter)),
			]),
		);
	}
	if (
		type === "withProperties" ||
		type === "asBaseObjectTypes" ||
		type === "withRelations" ||
		type === "knn" ||
		type === "knnV2"
	)
		return compile(body?.objectSet, seen);
	if (type === "asType") {
		const base = compile(body?.objectSet, seen);
		const target = body?.type;
		if (typeof target?.interfaceTypeRid === "string") {
			const implementing = new Set(implementersOf(target.interfaceTypeRid));
			return new Map([...base].filter(([id]) => implementing.has(id)));
		}
		const wanted = target?.objectTypeRid ?? target?.objectTypeId;
		if (typeof wanted !== "string") return new Map();
		const t = typeById(wanted);
		return t && base.has(t.id)
			? new Map([[t.id, base.get(t.id) as Expr]])
			: new Map();
	}
	if (type === "interfaceBase")
		return new Map(
			implementersOf(body?.interfaceTypeRid).map((id) => [
				id,
				{ op: "true" } as Expr,
			]),
		);
	if (type === "interfaceLinkSearchAround" && body?.interfaceLinkTypeRid) {
		const base = compile(body?.objectSet, seen);
		const linkRid = String(body?.interfaceLinkTypeRid ?? "");
		const out: TypeSet = new Map();
		for (const [id, expr] of base)
			for (const implementation of interfaceLinkImplementations(id, linkRid)) {
				const spec = findLink(implementation.linkTypeRid);
				const resolved = spec ? resolvedLink(spec) : undefined;
				if (!spec || !resolved) continue;
				const side = linkSideOf(implementation.startingFromLinkTypeSide);
				const fromOne = side ? side === "ONE" : resolved.one.id === id;
				if (fromOne && resolved.one.id === id)
					hopLink(out, resolved.one, spec.oneKey, resolved.many, spec.manyKey, expr);
				if (!fromOne && resolved.many.id === id)
					hopLink(out, resolved.many, spec.manyKey, resolved.one, spec.oneKey, expr);
			}
		return out;
	}
	if (
		type === "searchAround" ||
		type === "searchAroundRelation" ||
		type === "softLinkSearchAround" ||
		type === "interfaceLinkSearchAround"
	) {
		const base = compile(body?.objectSet, seen);
		const out: TypeSet = new Map();
		const hop = (
			from: ObjectType,
			fromKey: string,
			to: ObjectType,
			toKey: string,
			expr: Expr,
		) => hopLink(out, from, fromKey, to, toKey, expr);
		if (type === "softLinkSearchAround") {
			const mapping = body?.propertyMapping;
			const from = typeById(mapping?.fromProperty?.objectTypeRid);
			const to = typeById(mapping?.toProperty?.objectTypeRid);
			const fromField = from
				? fieldOf(from, mapping?.fromProperty?.propertyTypeRid)
				: undefined;
			const toField = to
				? fieldOf(to, mapping?.toProperty?.propertyTypeRid)
				: undefined;
			const expr = from ? base.get(from.id) : undefined;
			if (!from || !to || !fromField || !toField || !expr) return out;
			hop(from, fromField.name, to, toField.name, expr);
			return out;
		}
		const relationSide = body?.relationSide ?? body?.linkSide;
		const spec = findLink(
			body?.linkTypeRid ??
				body?.relationId ??
				body?.interfaceLinkTypeRid ??
				body?.interfaceLinkTypeId ??
				body?.linkType?.rid ??
				body?.interfaceLinkType?.rid,
		);
		const resolved = spec ? resolvedLink(spec) : undefined;
		if (!spec || !resolved) return out;
		const { one, many } = resolved;
		const selfLink = one.id === many.id;
		for (const [id, expr] of base) {
			if (id === one.id && (!selfLink || relationSide !== "TARGET"))
				hop(one, spec.oneKey, many, spec.manyKey, expr);
			if (id === many.id && (!selfLink || relationSide === "TARGET"))
				hop(many, spec.manyKey, one, spec.oneKey, expr);
		}
		return out;
	}
	if (type === "unioned" || type === "union") {
		const out: TypeSet = new Map();
		for (const set of body?.objectSets ?? [])
			for (const [id, expr] of compile(set, seen)) merge(out, id, expr);
		return out;
	}
	if (type === "intersected" || type === "intersect") {
		const sets: TypeSet[] = (body?.objectSets ?? []).map((set: any) =>
			compile(set, seen),
		);
		if (!sets.length) return new Map();
		return new Map(
			[...sets[0]]
				.filter(([id]) => sets.every((set) => set.has(id)))
				.map(([id]) => [id, and(...sets.map((set) => set.get(id) as Expr))]),
		);
	}
	if (type === "subtracted" || type === "subtract") {
		const [first, ...rest]: TypeSet[] = (body?.objectSets ?? []).map(
			(set: any) => compile(set, seen),
		);
		if (!first) return new Map();
		return new Map(
			[...first].map(([id, expr]) => [
				id,
				and(
					expr,
					...rest
						.filter((set) => set.has(id))
						.map((set) => not(set.get(id) as Expr)),
				),
			]),
		);
	}
	return new Map();
};

const parseRid = (rid: string) => {
	const m = /^ri\.phonograph2-objects\.main\.object\.([^.]+)\.(.+)$/.exec(rid);
	if (!m) return undefined;
	const t = typeById(m[1]);
	return t ? { t, pk: decodeURIComponent(m[2]) } : undefined;
};

const typedSet = (set: TypeSet) =>
	[...set]
		.map(([id, expr]) => ({ t: typeById(id) as ObjectType, expr }))
		.filter(({ t, expr }) => t && expr.op !== "false");

const countOf = async (t: ObjectType, expr: Expr) => {
	noteFilteredColumns(t, expr);
	const result = await execute({
		kind: "aggregate",
		input: filter(objectScan(t), expr),
		groupBy: [],
		metrics: [{ name: "count", fn: "count" }],
	});
	return Number(result.rows[0]?.[0] ?? 0);
};

const fetchRows = async (
	t: ObjectType,
	expr: Expr,
	sort: any[],
	limit: number,
	offset = 0,
) => {
	const requested = (Array.isArray(sort) ? sort : []).flatMap((s) => {
		const field = fieldOf(t, s?.propertyId?.propertyId ?? s?.propertyId);
		return field
			? [{ expr: col(field.name), desc: s?.sortOrder === "DESCENDING" }]
			: [];
	});
	const primary = fieldOf(t, t.primaryKey);
	const tiebreak = primary ? [{ expr: col(primary.name), desc: false }] : [];
	const filtered = filter(objectScan(t), expr);
	const result = await execute({
		kind: "limit",
		input: { kind: "sort", input: filtered, keys: [...requested, ...tiebreak] },
		limit,
		offset,
	});
	return rowsFrom(t, result);
};

const findByRid = async (rid: string): Promise<Resolved | undefined> => {
	const parsed = parseRid(rid);
	if (!parsed) return undefined;
	const pkField = fieldOf(parsed.t, parsed.t.primaryKey);
	const value = pkField ? literal(pkField, parsed.pk) : undefined;
	if (value === undefined) return undefined;
	const [row] = await fetchRows(
		parsed.t,
		{ op: "eq", left: col(parsed.t.primaryKey), right: lit(value) },
		[],
		1,
	);
	return row ? { t: parsed.t, row } : undefined;
};

const loadMany = async (rids: string[]) => {
	const byType = new Map<
		string,
		{ t: ObjectType; values: (string | number | boolean)[] }
	>();
	for (const rid of rids) {
		const parsed = parseRid(rid);
		const pkField = parsed ? fieldOf(parsed.t, parsed.t.primaryKey) : undefined;
		const value = parsed && pkField ? literal(pkField, parsed.pk) : undefined;
		if (!parsed || value === undefined) continue;
		const entry = byType.get(parsed.t.id) ?? { t: parsed.t, values: [] };
		entry.values.push(value);
		byType.set(parsed.t.id, entry);
	}
	const found = new Map<string, Resolved>();
	await Promise.all(
		[...byType.values()].map(async ({ t, values }) => {
			const rows = await fetchRows(
				t,
				{ op: "in", arg: col(t.primaryKey), values },
				[],
				values.length,
			);
			for (const row of rows)
				found.set(objectRid(t.id, row[t.primaryKey] ?? ""), { t, row });
		}),
	);
	return found;
};

export const loadObjectRows = async (rids: string[]) => {
	const found = await loadMany(rids);
	return new Map([...found].map(([rid, { row }]) => [rid, row]));
};

const pageOf = async (
	set: TypeSet,
	sort: any[],
	size: number,
	token: string | null,
	only?: string[],
	derived?: any[],
) => {
	const start = Math.max(0, Number(token) || 0);
	const parts = typedSet(set);
	const [first] = parts;
	const whole =
		start === 0 && parts.length === 1
			? await fetchRows(first.t, first.expr, sort, size)
			: undefined;
	const complete = whole && whole.length < size;
	if (complete) noteFilteredColumns(first.t, first.expr);
	const counts = complete
		? [whole.length]
		: await Promise.all(parts.map(({ t, expr }) => countOf(t, expr)));
	const total = counts.reduce((a, b) => a + b, 0);
	const rows: Resolved[] = [];
	let skip = start;
	for (const [index, { t, expr }] of parts.entries()) {
		if (rows.length >= size) break;
		if (skip >= counts[index]) {
			skip -= counts[index];
			continue;
		}
		const fetched =
			whole ?? (await fetchRows(t, expr, sort, size - rows.length, skip));
		skip = 0;
		rows.push(...fetched.map((row) => ({ t, row })));
	}
	const end = start + rows.length;
	const objects = rows.map((r) => toObject(r.t, r.row, only));
	if (derived?.length)
		await Promise.all(
			rows.map(async (r, index) => {
				const extra = await derivedPropsOf(r.t, r.row, derived);
				objects[index].properties = {
					...objects[index].properties,
					...extra,
				};
			}),
		);
	return {
		objects,
		rids: rows.map((r) => objectRid(r.t.id, r.row[r.t.primaryKey] ?? "")),
		next: end < total && rows.length ? String(end) : null,
		total,
	};
};

export const pageObjectSet = async (
	objectSet: unknown,
	sort: any[] = [],
	pageSize = 100,
	pageToken: string | null = null,
	propertySet?: unknown,
) =>
	pageOf(
		compile(objectSet),
		sort,
		pageSize,
		pageToken,
		selectedProps(propertySet),
	);

const typesOf = (
	objectSet: unknown,
	seen = new Set<string>(),
): ObjectType[] => {
	if (!objectSet || typeof objectSet !== "object") return [];
	const definition = objectSet as Record<string, any>;
	const type = String(definition.type);
	const body = definition[type];
	if (["objectSetRid", "reference", "referenced"].includes(type)) {
		const rid =
			body?.objectSetRid ?? (typeof body === "string" ? body : body?.reference);
		if (!rid || seen.has(rid) || !temporarySets.has(rid)) return [];
		return typesOf(temporarySets.get(rid), new Set([...seen, rid]));
	}
	if (
		[
			"filtered",
			"withProperties",
			"asBaseObjectTypes",
			"withRelations",
		].includes(type)
	)
		return typesOf(body?.objectSet, seen);
	if (
		[
			"unioned",
			"union",
			"intersected",
			"intersect",
			"subtracted",
			"subtract",
		].includes(type)
	) {
		const candidates: ObjectType[][] = (body?.objectSets ?? []).map(
			(set: unknown) => typesOf(set, seen),
		);
		if (type === "subtracted" || type === "subtract")
			return candidates[0] ?? [];
		if (type === "intersected" || type === "intersect")
			return (candidates[0] ?? []).filter((candidate) =>
				candidates.every((types) =>
					types.some((item) => item.rid === candidate.rid),
				),
			);
		return [
			...new Map(candidates.flat().map((item) => [item.rid, item])).values(),
		];
	}
	return [...compile(objectSet).keys()].flatMap((id) => {
		const t = typeById(id);
		return t ? [t] : [];
	});
};

export const objectSetObjectTypeRids = (rid: string) =>
	typesOf(temporarySets.get(rid)).map((type) => type.rid);

export const objectSetResultTypes = (objectSet: unknown) => typesOf(objectSet);

const referencedLinks = (objectSet: any, seen = new Set<string>()): string[] => {
	if (!objectSet || typeof objectSet !== "object") return [];
	const type = objectSet.type;
	const body = objectSet[type];
	if (["objectSetRid", "reference", "referenced"].includes(type)) {
		const rid = body?.objectSetRid ?? (typeof body === "string" ? body : body?.reference);
		if (!rid || seen.has(rid)) return [];
		return referencedLinks(temporarySets.get(rid), new Set([...seen, rid]));
	}
	if (!body || typeof body !== "object") return [];
	const link = ["searchAround", "searchAroundRelation", "interfaceLinkSearchAround"].includes(type)
		? findLink(body.linkTypeRid ?? body.relationId ?? body.interfaceLinkTypeRid ?? body.linkType?.rid)
		: undefined;
	return [...new Set([
		...(link ? [linkRid(link.id)] : []),
		...referencedLinks(body.objectSet, seen),
		...(Array.isArray(body.objectSets) ? body.objectSets.flatMap((set: unknown) => referencedLinks(set, seen)) : []),
	])];
};

type MetricSpec = { key: string; kind: string; propId: unknown };

const metricSpecs = (metrics: Record<string, any>): MetricSpec[] =>
	Object.entries(metrics ?? {}).map(([key, spec]) => {
		const kind = spec?.type ?? Object.keys(spec ?? {})[0] ?? "count";
		const body = spec?.[kind] ?? {};
		return {
			key,
			kind,
			propId:
				body?.propertyIdentifier?.propertyTypeRid ??
				body?.propertyIdentifier?.propertyId ??
				body?.property?.propertyId ??
				body?.propertyId ??
				body?.property,
		};
	});

type Partial = {
	rows: number;
	n: number;
	sum: number;
	min: number | null;
	max: number | null;
	distinct: number;
};

const distinctKinds = new Set([
	"approximateDistinct",
	"exactDistinct",
	"cardinality",
]);

const metricColumns = (t: ObjectType, specs: MetricSpec[]) =>
	specs.flatMap((spec, index) => {
		const field = fieldOf(t, spec.propId);
		if (!field) return [];
		const kind = kinds[field.type] ?? "string";
		if (distinctKinds.has(spec.kind))
			return [
				{
					name: `m${index}_distinct`,
					fn: "distinct" as const,
					expr: col(field.name),
				},
			];
		const temporal = kind === "timestamp" || kind === "date";
		if (!numeric.has(kind) && !temporal) return [];
		const arg: Expr = temporal
			? { op: "epochMs", arg: col(field.name) }
			: col(field.name);
		const wanted: Record<string, ("countOf" | "sum" | "min" | "max")[]> = {
			sum: ["sum"],
			avg: ["sum", "countOf"],
			mean: ["sum", "countOf"],
			min: ["min"],
			max: ["max"],
		};
		const suffix = { countOf: "n", sum: "sum", min: "min", max: "max" };
		return (wanted[spec.kind] ?? []).map((fn) => ({
			name: `m${index}_${suffix[fn]}`,
			fn,
			expr: arg,
		}));
	});

const readPartials = (
	specs: MetricSpec[],
	columns: string[],
	values: unknown[],
) => {
	const at = (name: string) => {
		const index = columns.indexOf(name);
		const value = index < 0 ? null : values[index];
		return value === null || value === undefined ? null : Number(value);
	};
	const rows = at("count") ?? 0;
	return [...specs.keys()].map(
		(index): Partial => ({
			rows,
			n: at(`m${index}_n`) ?? 0,
			sum: at(`m${index}_sum`) ?? 0,
			min: at(`m${index}_min`),
			max: at(`m${index}_max`),
			distinct: at(`m${index}_distinct`) ?? 0,
		}),
	);
};

const combine = (specs: MetricSpec[], partials: Partial[][]) =>
	Object.fromEntries(
		specs.map((spec, index) => {
			const parts = partials.map((p) => p[index]);
			const rows = parts.reduce((a, p) => a + p.rows, 0);
			const n = parts.reduce((a, p) => a + p.n, 0);
			const sum = parts.reduce((a, p) => a + p.sum, 0);
			const mins = parts.flatMap((p) => (p.min === null ? [] : [p.min]));
			const maxs = parts.flatMap((p) => (p.max === null ? [] : [p.max]));
			const kind = spec.kind;
			if (kind === "count") return [spec.key, rows];
			if (kind === "sum") return [spec.key, sum];
			if (kind === "avg" || kind === "mean")
				return [spec.key, n ? sum / n : null];
			if (kind === "min")
				return [spec.key, mins.length ? Math.min(...mins) : null];
			if (kind === "max")
				return [spec.key, maxs.length ? Math.max(...maxs) : null];
			if (
				kind === "approximateDistinct" ||
				kind === "exactDistinct" ||
				kind === "cardinality"
			)
				return [spec.key, parts.reduce((a, p) => a + p.distinct, 0)];
			return [spec.key, rows];
		}),
	);

const computeMetrics = async (set: TypeSet, specs: MetricSpec[]) => {
	const partials = await Promise.all(
		typedSet(set).map(async ({ t, expr }) => {
			const result = await execute({
				kind: "aggregate",
				input: filter(objectScan(t), expr),
				groupBy: [],
				metrics: [{ name: "count", fn: "count" }, ...metricColumns(t, specs)],
			});
			return readPartials(
				specs,
				result.columns.map((c) => c.name),
				result.rows[0] ?? [],
			);
		}),
	);
	return combine(specs, partials);
};

type Group = {
	key: unknown;
	set: TypeSet;
	metrics: Record<string, unknown>;
	rows: number;
};

const BUCKET_LIMIT = 1000;
const DATE_BUCKET_LIMIT = 20_000;

const groups = async (
	set: TypeSet,
	dimension: any,
	specs: MetricSpec[],
): Promise<Group[]> => {
	if (!dimension) return [];
	const parts = typedSet(set);
	if (dimension.type === "objectType") {
		const out = await Promise.all(
			parts.map(async ({ t, expr }) => {
				const metrics = await computeMetrics(new Map([[t.id, expr]]), specs);
				const rows = await countOf(t, expr);
				return rows
					? [{ key: t.id, set: new Map([[t.id, expr]]), metrics, rows }]
					: [];
			}),
		);
		return out.flat();
	}
	const exact = dimension.type === "exactValue";
	if (!exact && dimension.type !== "propertyValue") return [];
	const propertyId = exact
		? (dimension.exactValue?.propertyType ??
			dimension.exactValue?.propertyId ??
			dimension.exactValue?.property)
		: (dimension.propertyValue?.propertyIdentifier?.propertyTypeRid ??
			dimension.propertyValue?.propertyIdentifier?.propertyId ??
			dimension.propertyValue?.propertyId);
	const fixed = exact
		? undefined
		: dimension.propertyValue?.bucketing?.numeric?.fixedWidth;
	const date =
		!exact && dimension.propertyValue?.bucketing?.type === "date"
			? dimension.propertyValue.bucketing.date
			: undefined;
	const dateCount = Math.max(1, Number(date?.interval?.value) || 1);
	const months = date
		? ({ YEAR: 12, MONTH: 1 } as Record<string, number>)[date.interval?.unit]
		: undefined;
	const duration = date
		? ((
				{
					WEEK: 604800000,
					DAY: 86400000,
					HOUR: 3600000,
					MINUTE: 60000,
					SECOND: 1000,
				} as Record<string, number>
			)[date.interval?.unit] ?? 0) * dateCount
		: 0;
	if (date && !months && !duration) return [];
	const zoneOf = (zone: any): string => {
		const id = zone?.timeZoneId ?? zone?.id;
		const name = typeof id === "string" ? id : (id?.timeZoneId ?? id?.id);
		return typeof name === "string" && /^[A-Za-z0-9_+\-/]+$/.test(name)
			? name
			: "UTC";
	};
	const tz = zoneOf(date?.timeZone ?? date?.timezone ?? date);
	const zonedUnit =
		date && (dateCount === 1 || tz !== "UTC")
			? (
					{
						YEAR: "year",
						MONTH: "month",
						WEEK: "weekMonday",
						DAY: "day",
						HOUR: "hour",
						MINUTE: "minute",
						SECOND: "second",
					} as Record<string, TimeUnit>
				)[date.interval?.unit]
			: undefined;
	const folded = Boolean(zonedUnit) && dateCount > 1;
	const zoned = new Intl.DateTimeFormat("en-US", {
		timeZone: tz,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	});
	const wallOf = (instant: number) => {
		const local = Object.fromEntries(
			zoned
				.formatToParts(instant)
				.map((part) => [part.type, Number(part.value)]),
		);
		return {
			...local,
			ms: Date.UTC(
				local.year,
				local.month - 1,
				local.day,
				local.hour,
				local.minute,
				local.second,
			),
		};
	};
	const instantOf = (wall: number, near: number) => {
		const first = wall - (wallOf(near).ms - near);
		return wall - (wallOf(first).ms - first);
	};
	const foldedAt = (start: number) => {
		const unit = String(date?.interval?.unit);
		const local = wallOf(start);
		if (unit === "YEAR" || unit === "MONTH") {
			const monthsPer = unit === "YEAR" ? 12 * dateCount : dateCount;
			const index = Math.floor((local.year * 12 + local.month - 1) / monthsPer);
			const first = index * monthsPer;
			const aligned = Date.UTC(Math.floor(first / 12), first % 12, 1);
			return { index, key: instantOf(aligned, start) };
		}
		const width =
			({
				WEEK: 604800000,
				DAY: 86400000,
				HOUR: 3600000,
				MINUTE: 60000,
				SECOND: 1000,
			}[unit] as number) * dateCount;
		const origin = unit === "WEEK" ? -259200000 : 0;
		const index = Math.floor((local.ms - origin) / width);
		return { index, key: instantOf(index * width + origin, start) };
	};
	const fielded = parts.flatMap(({ t, expr }) => {
		const field = fieldOf(t, propertyId);
		return field ? [{ t, expr, field }] : [];
	});
	let width = 1;
	if (fixed) {
		const ranges = await Promise.all(
			fielded.map(async ({ t, expr, field }) => {
				const result = await execute({
					kind: "aggregate",
					input: filter(objectScan(t), expr),
					groupBy: [],
					metrics: [
						{ name: "lo", fn: "min", expr: col(field.name) },
						{ name: "hi", fn: "max", expr: col(field.name) },
					],
				});
				const [lo, hi] = result.rows[0] ?? [];
				return lo === null || lo === undefined ? [] : [Number(lo), Number(hi)];
			}),
		);
		const values = ranges.flat();
		const lo = values.length ? Math.min(...values) : 0;
		const hi = values.length ? Math.max(...values) : 0;
		width =
			Number(fixed.bucketWidth) > 0
				? Number(fixed.bucketWidth)
				: hi > lo
					? (hi - lo) / 25
					: 1;
	}
	const merged = new Map<
		string,
		{ key: unknown; set: TypeSet; partials: Partial[][]; rows: number }
	>();
	await Promise.all(
		fielded.map(async ({ t, expr, field }) => {
			const column = col(field.name);
			const dateBase: Expr = {
				op: months ? "monthIndex" : "epochMs",
				arg: column,
			};
			const dateWidth = months ? months * dateCount : duration;
			const zonedKey: Expr | undefined = zonedUnit
				? { op: "timeBucket", arg: column, unit: zonedUnit, tz }
				: undefined;
			const keyExpr: Expr = date
				? (zonedKey ?? {
						op: "bucket",
						arg: dateBase,
						width: dateWidth,
						origin: date.interval?.unit === "WEEK" ? -259200000 : 0,
					})
				: fixed
					? { op: "bucket", arg: column, width }
					: column;
			const present: Expr = numeric.has(kinds[field.type] ?? "string")
				? not({ op: "isNull", arg: column })
				: { op: "notEmpty", arg: column };
			const result = await execute({
				kind: "limit",
				limit: date ? DATE_BUCKET_LIMIT : BUCKET_LIMIT,
				input: {
					kind: "sort",
					keys:
						fixed || date
							? [{ expr: col("key") }]
							: [{ expr: col("count"), desc: true }],
					input: {
						kind: "aggregate",
						input: filter(
							objectScan(t),
							exact ? expr : and(expr, present),
						),
						groupBy: [{ name: "key", expr: keyExpr }],
						metrics: [
							{ name: "count", fn: "count" },
							...metricColumns(t, specs),
						],
					},
				},
			});
			const names = result.columns.map((c) => c.name);
			for (const values of result.rows) {
				const raw = values[0];
				const text = toText(raw, field);
				const start = Number(raw);
				const key = date
					? String(
							months && !zonedKey
								? Date.UTC(Math.floor(start / 12), start % 12, 1)
								: start,
						)
					: fixed
						? start
						: exact
							? cast(field, text)
							: plain(cast(field, text));
				const bucketExpr: Expr =
					raw === null || raw === undefined
						? { op: "isNull", arg: column }
						: date
							? zonedKey
								? { op: "eq", left: zonedKey, right: lit(start) }
								: and(
										{ op: "gte", left: dateBase, right: lit(start) },
										{ op: "lt", left: dateBase, right: lit(start + dateWidth) },
									)
							: fixed
								? and(
										{ op: "gte", left: column, right: lit(Number(raw)) },
										{ op: "lt", left: column, right: lit(Number(raw) + width) },
									)
								: {
										op: "eq",
										left: column,
										right: lit(literal(field, text) ?? text),
									};
				const mapKey = exact
					? `${t.id}:${JSON.stringify(plain(key as Value))}`
					: folded
						? JSON.stringify(foldedAt(start).index)
						: JSON.stringify(key);
				const entry = merged.get(mapKey) ?? {
					key,
					set: new Map(),
					partials: [],
					rows: 0,
				};
				entry.rows += Number(values[names.indexOf("count")]) || 0;
				if (folded) entry.key = String(foldedAt(start).key);
				merge(entry.set, t.id, and(expr, bucketExpr));
				entry.partials.push(readPartials(specs, names, values));
				merged.set(mapKey, entry);
			}
		}),
	);
	return [...merged.values()].map((entry) => ({
		key: entry.key,
		set: entry.set,
		metrics: combine(specs, entry.partials),
		rows: entry.rows,
	}));
};

const bucketingOf = (dimension: any) =>
	dimension?.type === "objectType"
		? dimension.objectType?.bucketing
		: dimension?.type === "exactValue"
			? dimension.exactValue
			: dimension?.propertyValue?.bucketing?.[
					dimension?.propertyValue?.bucketing?.type
				];

const keepKey = (filterSpec: any, key: unknown) => {
	if (!filterSpec) return true;
	const kind = filterSpec.type;
	const body = filterSpec[kind];
	const text = String(key);
	if (kind === "includeValues")
		return (body?.values ?? []).map(String).includes(text);
	if (kind === "excludeValues")
		return !(body?.values ?? []).map(String).includes(text);
	const matches = safeRegexTest(`^(?:${body?.regex ?? ""})$`, undefined, text) === true;
	if (kind === "includeByRegex") return matches;
	if (kind === "excludeByRegex") return !matches;
	return true;
};

const compareKeys = (a: unknown, b: unknown) =>
	typeof a === "number" && typeof b === "number"
		? a - b
		: String(a).localeCompare(String(b), undefined, { numeric: true });

const shapeGroups = (
	found: Group[],
	dimension: any,
	ordering: any,
): Group[] => {
	const bucketing = bucketingOf(dimension);
	const kept = found.filter((group) =>
		keepKey(bucketing?.valueFilter, group.key),
	);
	const ordered: any[] = Array.isArray(ordering) ? ordering : [];
	const naturalKeyOrder =
		dimension?.propertyValue?.bucketing?.type === "date" ||
		dimension?.propertyValue?.bucketing?.type === "numeric";
	const comparators = ordered.flatMap((item) => {
		const kind = item?.type;
		const body = item?.[kind];
		const sign = body?.direction === "DESCENDING" ? -1 : 1;
		if (kind === "keyOrdering")
			return [(a: Group, b: Group) => sign * compareKeys(a.key, b.key)];
		const name =
			kind === "valueOrdering"
				? body?.metricName
				: (body?.metricName ?? body?.metricReference);
		if (typeof name !== "string") return [];
		return [
			(a: Group, b: Group) => {
				const left = a.metrics[name];
				const right = b.metrics[name];
				if (left == null || right == null)
					return left == null ? (right == null ? 0 : 1) : -1;
				return sign * (Number(left) - Number(right));
			},
		];
	});
	const fallback = naturalKeyOrder
		? (a: Group, b: Group) => compareKeys(a.key, b.key)
		: (a: Group, b: Group) => b.rows - a.rows || compareKeys(a.key, b.key);
	const sorted =
		comparators.length || !naturalKeyOrder
			? [...kept].sort((a, b) => {
					for (const compare of comparators) {
						const result = compare(a, b);
						if (result) return result;
					}
					return fallback(a, b) || compareKeys(a.key, b.key);
				})
			: kept;
	const limit = Number(bucketing?.maxBuckets);
	return Number.isFinite(limit) && limit > 0 ? sorted.slice(0, limit) : sorted;
};

const nullGroup = async (
	set: TypeSet,
	dimension: any,
	specs: MetricSpec[],
): Promise<Group | undefined> => {
	const bucketing = bucketingOf(dimension);
	if (!bucketing?.shouldCreateNullValueBucket) return undefined;
	const propertyId =
		dimension?.propertyValue?.propertyIdentifier?.propertyTypeRid ??
		dimension?.propertyValue?.propertyIdentifier?.propertyId ??
		dimension?.propertyValue?.propertyId;
	const out: TypeSet = new Map();
	for (const { t, expr } of typedSet(set)) {
		const field = fieldOf(t, propertyId);
		if (!field) continue;
		const column = col(field.name);
		merge(
			out,
			t.id,
			and(
				expr,
				numeric.has(kinds[field.type] ?? "string")
					? { op: "isNull", arg: column }
					: not({ op: "notEmpty", arg: column }),
			),
		);
	}
	if (!out.size) return undefined;
	const metrics = await computeMetrics(out, specs);
	const rows = (
		await computeMetrics(out, [{ key: "n", kind: "count", propId: undefined }])
	).n as number;
	return rows ? { key: null, set: out, metrics, rows } : undefined;
};

const ridCache = new Map<string, string[]>();

export const objectSetPlans = (definition: unknown) =>
	typedSet(compile(definition)).map(({ t, expr }) => {
		noteFilteredColumns(t, expr);
		return { t, plan: filter(objectScan(t), expr) };
	});

export const objectRidsOfDefinition = async (definition: unknown) => {
	const rows = await Promise.all(
		typedSet(compile(definition)).map(async ({ t, expr }) =>
			(
				await execute({
					kind: "limit",
					limit: 10_000,
					input: {
						kind: "project",
						input: filter(objectScan(t), expr),
						columns: [{ name: t.primaryKey, expr: col(t.primaryKey) }],
					},
				})
			).rows.map(([pk]) => objectRid(t.id, toText(pk))),
		),
	);
	return rows.flat();
};

export const objectSetDefinitionOf = (rid: string) => temporarySets.get(rid);

export const refreshObjectSetRids = async (rid: string) => {
	const definition = temporarySets.get(rid);
	if (!definition) return [];
	const rids = await objectRidsOfDefinition(definition);
	ridCache.set(rid, rids);
	return rids;
};

export const objectSetObjectRids = (rid: string) => {
	const cached = ridCache.get(rid);
	refreshObjectSetRids(rid).catch(() => undefined);
	return cached ?? [];
};

export type ExportTable = {
	typeId: string;
	displayName: string;
	columns: { id: string; displayName: string; kind: string }[];
	rows: (string | number | boolean | null)[][];
};

export const exportLimit = 200_000;

const countTypedSet = async (parts: ReturnType<typeof typedSet>) => {
	const counts = await Promise.all(parts.map(({ t, expr }) => countOf(t, expr)));
	return counts.reduce((sum, count) => sum + count, 0);
};

export const countExportObjects = (objectSet: unknown) =>
	countTypedSet(typedSet(compile(objectSet)));

const propertyTitle = (name: string) => {
	const text = name.replace(/_/g, " ");
	return text.charAt(0).toUpperCase() + text.slice(1);
};

export const exportObjectSetTables = async (
	objectSet: unknown,
	columnOrder: Record<string, unknown[]> | undefined,
	sort: unknown[] | undefined,
): Promise<{ tables: ExportTable[]; total: number }> => {
	const parts = typedSet(compile(objectSet));
	const total = await countTypedSet(parts);
	if (total > exportLimit) return { tables: [], total };
	const tables = await Promise.all(
		parts.map(async ({ t, expr }): Promise<ExportTable> => {
			const requested = columnOrder?.[t.id] ?? columnOrder?.[t.rid];
			const picked = (requested ?? []).flatMap((id) => {
				const field = fieldOf(t, id);
				return field ? [field] : [];
			});
			const fields = picked.length ? picked : t.fields;
			const rows = await fetchRows(t, expr, sort ?? [], exportLimit);
			return {
				typeId: t.id,
				displayName: t.displayName,
				columns: fields.map((f) => ({
					id: f.name,
					displayName: propertyTitle(f.name),
					kind: kinds[f.type] ?? "string",
				})),
				rows: rows.map((row) =>
					fields.map((f) => {
						const raw = row[f.name];
						if (raw === undefined || raw === "") return null;
						const kind = kinds[f.type] ?? "string";
						if (numeric.has(kind)) {
							const n = Number(raw);
							return Number.isNaN(n) ? raw : n;
						}
						if (kind === "boolean") return raw.toLowerCase() === "true";
						return raw;
					}),
				),
			};
		}),
	);
	return { tables, total };
};

export const temporaryObjectSet = (rid: string) => temporarySets.get(rid);

const aggregateNode = async (
	set: TypeSet,
	node: any,
	v2 = false,
	precomputed?: Record<string, unknown>,
): Promise<any> => {
	const metrics =
		precomputed ??
		(await computeMetrics(set, metricSpecs(node?.metrics ?? {})));
	const subAggregations: Record<string, unknown> = {};
	await Promise.all(
		Object.entries(node?.subAggregations ?? {}).map(async ([key, sub]) => {
			const inner =
				(sub as any)?.type === "metrics" ? (sub as any).metrics : (sub as any);
			const specs = metricSpecs(inner?.metrics ?? {});
			const found = await groups(set, inner?.dimension, specs);
			const shaped = shapeGroups(found, inner?.dimension, inner?.ordering);
			const shown = new Set(shaped);
			const render = async (group: Group) =>
				(await aggregateNode(
					group.set,
					{ ...inner, metrics: inner?.metrics },
					v2,
					group.metrics,
				)) as object;
			const empty = await nullGroup(set, inner?.dimension, specs);
			subAggregations[key] = {
				buckets: await Promise.all(
					shaped.map(async (group) => ({
						key: group.key,
						...(await render(group)),
					})),
				),
				itemsInOtherBuckets: found
					.filter((group) => !shown.has(group))
					.reduce((total, group) => total + group.rows, 0),
				resultAccuracy: { type: "accurate", accurate: {} },
				...(empty ? { nullValueBucket: await render(empty) } : {}),
			};
		}),
	);
	if (!v2) return { metrics, subAggregations };
	return {
		metrics: Object.fromEntries(
			Object.entries(metrics).map(([key, value]) => [
				key,
				value == null ? null : { type: "double", double: value },
			]),
		),
		subAggregations: Object.fromEntries(
			Object.entries(subAggregations).map(([key, value]) => {
				const result = value as any;
				return [
					key,
					{
						...result,
						buckets: {
							type: "simpleKeyBuckets",
							simpleKeyBuckets: result.buckets,
						},
					},
				];
			}),
		),
	};
};

export const aggregateObjectSet = (
	objectSet: unknown,
	aggregation: unknown,
	v2 = false,
) => aggregateNode(compile(objectSet), aggregation, v2);

export const suggestObjectSet = async (request: any) => {
	const query = String(
		request?.query ?? request?.prefix ?? request?.text ?? request?.input ?? "",
	)
		.trim()
		.toLowerCase();
	const pageSize = Math.min(Math.max(Number(request?.pageSize) || 10, 1), 100);
	const p = await pageOf(
		compile(request?.objectSet),
		[],
		1000,
		null,
		selectedProps(request?.propertySet),
	);
	const seen = new Set<string>();
	const suggestions: Array<Record<string, unknown>> = [];
	for (const object of p.objects) {
		const values = [object.title, ...Object.values(object.properties ?? {})]
			.map((value: any) => plain(value as Value))
			.filter((value): value is string | number | boolean => value != null);
		for (const value of values) {
			const text = String(value);
			if (query && !text.toLowerCase().includes(query)) continue;
			if (seen.has(text)) continue;
			seen.add(text);
			suggestions.push({
				text,
				value: { type: "string", string: text },
				object,
			});
			if (suggestions.length >= pageSize) return suggestions;
		}
	}
	return suggestions;
};

const linkedRows = async (t: ObjectType, key: string, value: string) => {
	const field = fieldOf(t, key);
	const typed = field ? literal(field, value) : undefined;
	if (typed === undefined) return [];
	return fetchRows(
		t,
		{ op: "eq", left: col(key), right: lit(typed) },
		[],
		1000,
	);
};

const derivedGroups = (body: any) => {
	const wp = body?.objectSet?.withProperties;
	const groups = Array.isArray(wp?.derivedProperties)
		? wp.derivedProperties
		: Array.isArray(body?.derivedProperties)
			? body.derivedProperties
			: [];
	return groups;
};

const derivedRelationId = (definition: any): string | undefined => {
	const inner = definition?.[definition?.type];
	const linkDef = inner?.linkDefinition ?? definition?.linkDefinition;
	return linkDef?.nativeLink?.relationIdentifier?.relationId ??
		linkDef?.nativeLink?.relationIdentifier?.rid ??
		linkDef?.relationIdentifier?.relationId;
};

const derivedValue = async (
	t: ObjectType,
	row: Row,
	definition: any,
): Promise<Value | null> => {
	const type = definition?.type;
	const inner = type ? definition[type] : undefined;
	if (!inner) return null;
	if (type === "linkedProperty") {
		const spec = findLink(derivedRelationId(definition));
		if (!spec || t.id !== spec.manySide) return null;
		const target = typeById(spec.oneSide);
		const propId =
			inner?.linkedPropertyIdentifier?.propertyId ??
			inner?.linkedPropertyIdentifier?.propertyTypeRid;
		const field = target ? fieldOf(target, propId) : undefined;
		if (!target || !field) return null;
		const key = row[spec.manyKey];
		if (key === "" || key == null) return null;
		const [linked] = await linkedRows(target, spec.oneKey, String(key));
		return linked ? cast(field, linked[field.name]) : { type: "null", null: {} };
	}
	if (type === "aggregatedProperty") {
		const spec = findLink(derivedRelationId(definition));
		if (!spec || t.id !== spec.oneSide) return null;
		const target = typeById(spec.manySide);
		if (!target) return null;
		const aggregation = inner?.aggregation;
		const aggType = aggregation?.type;
		const prop = aggregation?.[aggType]?.property;
		const propId = prop?.propertyId ?? prop?.propertyTypeRid ?? prop;
		const field = fieldOf(target, propId);
		const limit = aggregation?.[aggType]?.limit ?? 100;
		const key = row[spec.oneKey];
		if (key === "" || key == null)
			return { type: "array", array: { values: [] } };
		const rows = await linkedRows(target, spec.manyKey, String(key));
		if (aggType === "count")
			return { type: "long", long: String(rows.length) };
		if (!field)
			return { type: "array", array: { values: [] } };
		const values = rows
			.slice(0, limit)
			.map((r) => cast(field, r[field.name]))
			.filter((v) => v.type !== "null");
		return { type: "array", array: { values } };
	}
	return null;
};

const derivedPropsOf = async (
	t: ObjectType,
	row: Row,
	groups: any[],
): Promise<Record<string, Value>> => {
	const group = groups.find(
		(g) =>
			g?.objectTypeOrInterfaceIdentifier === t.rid ||
			g?.objectTypeOrInterfaceIdentifier === t.id,
	);
	if (!group) return {};
	const specs = Array.isArray(group.derivedProperties)
		? group.derivedProperties
		: [];
	const out: Record<string, Value> = {};
	for (const spec of specs) {
		const pid =
			spec?.propertyIdentifier?.propertyId ??
			spec?.propertyIdentifier?.propertyTypeRid;
		if (!pid) continue;
		const value = await derivedValue(t, row, spec?.definition ?? spec?.value);
		if (value) out[`ri.ontology.main.property.${t.id}.${pid}`] = value;
	}
	return out;
};

const svc: Service = {
	name: "object-set-service",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		const b =
			method === "GET" || method === "DELETE" ? {} : ((await body()) ?? {});
		const pageSize = Math.min(
			Math.max(
				Number(b.pageSize) || Number(url.searchParams.get("pageSize")) || 100,
				1,
			),
			10000,
		);
		const pageToken =
			b.pageToken ??
			b.nextPageToken ??
			url.searchParams.get("pageToken") ??
			null;

		if (method === "POST" && ["/versionedObjectSets", "/versionedObjectSetsWithParent"].includes(rest)) {
			if (!b.objectSet || typeof b.objectSet !== "object") return json({ errorCode: "INVALID_ARGUMENT", errorName: "VersionedObjectSetService:InvalidObjectSet" }, 400);
			const parts = typeof b.path === "string" ? b.path.split("/") : [];
			const name = b.name ?? parts.pop();
			const parentPath = parts.join("/") || "/";
			const parent = typeof b.parentRid === "string" ? byRid(b.parentRid) : resources.find((resource) => pathOf(resource) === parentPath);
			if (!parent) return json({ errorCode: "NOT_FOUND", errorName: "VersionedObjectSetService:ParentNotFound" }, 404);
			if (typeof name !== "string" || !name.trim() || name.includes("/")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "VersionedObjectSetService:InvalidName" }, 400);
			await assertAccess(parent.rid, WRITE);
			const rid = `ri.object-set.main.versioned-object-set.${crypto.randomUUID()}`;
			const objectSetRid = materializedRid();
			await transaction(async () => {
				await kvSet(versionDefinitions, objectSetRid, b.objectSet);
				await kvSet("object-set-service:versioned", rid, { latestObjectSetRid: objectSetRid, parentRid: parent.rid, path: b.path, version: 1, latestVersion: 1 });
			});
			temporarySets.set(objectSetRid, b.objectSet);
			const timestamp = now();
			resources.push({ rid, name, parent: parent.rid, type: "versioned-object-set", createdBy: currentUser().id, createdAt: timestamp, updatedAt: timestamp });
			scheduleFlush();
			return json({ rid, objectSetRid, version: 1 });
		}
		if (method === "PUT" && ["/bulk/versionedObjectSets/latestVersion", "/bulk/versionedObjectSets/permissionCheck"].includes(rest)) {
			if (!Array.isArray(b.versionedObjectSetRids)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "VersionedObjectSetService:InvalidRequest" }, 400);
			const entries = await Promise.all(b.versionedObjectSetRids.map(async (rid: string) => {
				const latest = await kvGet<{ version: number }>("object-set-service:versioned", rid);
				if (rest.endsWith("permissionCheck")) {
					const read = await authorize(rid, READ);
					const write = await authorize(rid, WRITE);
					return [rid, { canRead: !!latest && read.allowed, canWrite: !!latest && write.allowed }];
				}
				const read = await authorize(rid, READ);
				return [rid, latest && read.allowed ? { latestVersion: { ...latest, latestVersion: latest.version } } : { error: { errorName: "VersionedObjectSetService:VersionedObjectSetNotFound" } }];
			}));
			return json({ [rest.endsWith("permissionCheck") ? "permissionCheckResponses" : "latestVersionResponses"]: Object.fromEntries(entries) });
		}
		const versionMatch = /^\/versionedObjectSets\/([^/]+)\/latestVersion$/.exec(rest);
		if (versionMatch && ["GET", "PUT"].includes(method)) {
			const rid = decodeURIComponent(versionMatch[1]);
			await assertAccess(rid, method === "GET" ? READ : WRITE);
			return transaction(async () => {
				const [row] = await pg`select value from kv where namespace = 'object-set-service:versioned' and key = ${rid} for update`; 
				if (!row) return json({ errorCode: "NOT_FOUND", errorName: "VersionedObjectSetService:VersionedObjectSetNotFound" }, 404);
				if (method === "GET") return json({ ...row.value, latestVersion: row.value.version });
				if (!b.objectSet || typeof b.objectSet !== "object") return json({ errorCode: "INVALID_ARGUMENT", errorName: "VersionedObjectSetService:InvalidObjectSet" }, 400);
				const objectSetRid = materializedRid();
				await kvSet(versionDefinitions, objectSetRid, b.objectSet);
				const latest = { ...row.value, latestObjectSetRid: objectSetRid, version: row.value.version + 1, latestVersion: row.value.version + 1 };
				await kvSet("object-set-service:versioned", rid, latest);
				temporarySets.set(objectSetRid, b.objectSet);
				return json(latest);
			});
		}
		if (method === "POST" && rest === "/objectSets/temporary") {
			const rid = tempRid();
			await storeSet(rid, b.objectSet);
			await refreshObjectSetRids(rid).catch(() => undefined);
			return json({ objectSetRid: rid });
		}

		if (method === "POST" && rest === "/object-set-service/v1/objectSets") {
			if (!b.objectSet || typeof b.objectSet !== "object")
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const rid = materializedRid();
			await storeSet(rid, b.objectSet);
			await refreshObjectSetRids(rid).catch(() => undefined);
			return json({ objectSetRid: rid });
		}

		if (method === "POST" && rest === "/objectSets") {
			const rid = materializedRid();
			await storeSet(rid, b.objectSet);
			await refreshObjectSetRids(rid).catch(() => undefined);
			return json({ objectSetRid: rid });
		}

		if (method === "PUT" && rest === "/objectSets/materialize") {
			const rid = materializedRid();
			await storeSet(rid, b.objectSet);
			await refreshObjectSetRids(rid).catch(() => undefined);
			return json({ objectSetRid: rid });
		}

		if (method === "GET" && rest.startsWith("/objectSets/")) {
			const rid = decodeURIComponent(rest.slice("/objectSets/".length));
			const def = temporarySets.get(rid);
			if (!def) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound", parameters: { objectSetRid: rid } }, 404);
			return json({
				objectSetRid: rid,
				objectSet: {
					objectSet: def,
				},
			});
		}

		const deleteMatch = /^\/objectSets\/([^/]+)$/.exec(rest);
		if (method === "DELETE" && deleteMatch) {
			const rid = decodeURIComponent(deleteMatch[1]);
			if (!temporarySets.has(rid))
				return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, { status: 404 });
			if (setOwners.get(rid) !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
			temporarySets.delete(rid);
			setOwners.delete(rid);
			ridCache.delete(rid);
			await Promise.all([saveTemporarySets(), saveSetOwners()]);
			return json({});
		}

		if (method === "PUT" && rest === "/bulk/objectSets") {
			const rids: string[] = b.objectSetRids ?? b.rids ?? [];
			return json({
				objectSetResponses: Object.fromEntries(rids.map((rid) => [rid,
					temporarySets.has(rid) ? { objectSetRid: rid, objectSet: { objectSet: temporarySets.get(rid) } } : null,
				])),
				objectSets: Object.fromEntries(
					rids.map((rid) => [
						rid,
						temporarySets.get(rid) ?? {
							type: "static",
							static: { objectRids: [] },
						},
					]),
				),
			});
		}

		if (method === "PUT" && rest === "/objectSets/objects") {
			const p = await pageOf(
				compile(b.objectSet),
				b.sort,
				pageSize,
				pageToken,
				selectedProps(b.propertySet),
			);
			return json({
				data: p.objects,
				objectRids: p.rids,
				totalObjects: p.total,
				nextPageToken: p.next,
			});
		}

		if (
			method === "POST" &&
			(rest === "/objectSets/objects/all/initial" ||
				rest === "/objectSets/objects/all/next")
		) {
			const p = await pageOf(
				compile(b.objectSet),
				b.sort,
				pageSize,
				rest.endsWith("/next") ? pageToken : null,
				selectedProps(b.propertySet),
				derivedGroups(b),
			);
			return json({
				results: p.objects,
				totalResults: p.total,
				nextPageToken: p.next,
				objectSetEntities: null,
				usageCost: 0,
			});
		}

		if (
			method === "PUT" &&
			(rest === "/objectSets/objects/top/initial" ||
				rest === "/objectSets/objects/top/next")
		) {
			const p = await pageOf(
				compile(b.objectSet),
				b.sort,
				pageSize,
				rest.endsWith("/next") ? pageToken : null,
				selectedProps(b.propertySet),
				derivedGroups(b),
			);
			return json({
				results: p.objects,
				totalResults: p.total,
				nextPageToken: p.next,
				objectSetEntities: null,
				usageCost: 0,
			});
		}

		if (method === "PUT" && rest === "/objects/load") {
			const only = selectedProps(b.propertySet);
			const ids = (b.objectIdentifiers ?? []).map(
				(id: any) => {
					if (typeof id === "string") return id;
					if (id?.objectRid) return id.objectRid;
					const located = id?.objectLocatorV2 ?? id?.objectLocator;
					if (located?.objectTypeRid && located?.objectPrimaryKey) {
						const typeId = located.objectTypeRid.split(".").pop();
						const pkObj = Object.values(located.objectPrimaryKey)[0] as any;
						const pk = pkObj?.string ?? pkObj?.integer ?? pkObj?.double ?? String(pkObj);
						return `ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;
					}
					return id;
				}
			);
			const found = await loadMany(
				ids.filter((rid: unknown): rid is string => typeof rid === "string"),
			);
			const results = ids.map((rid: unknown) => {
				const f = typeof rid === "string" ? found.get(rid) : undefined;
				return f ? toObject(f.t, f.row, only) : null;
			});
			return json({ results });
		}

		if (method === "PUT" && rest === "/objectSets/objectTypes") {
			const types = typesOf(b.objectSet);
			const rids = types.map((t) => t.rid);
			return json({
				objectTypes: rids,
				objectTypeRids: rids,
				objectTypeIds: types.map((t) => t.id),
				interfaceTypeRids: [],
			});
		}

		if (method === "PUT" && rest === "/objectSets/resultTypes") {
			const types = typesOf(b.objectSet);
			const rids = types.map((t) => t.rid);
			return json({
				resultTypes: rids,
				objectTypeRids: rids,
				interfaceTypeRids: [],
				resultObjectTypes: {
					objectTypeRids: rids,
					objectTypeIds: types.map((t) => t.id),
				},
				resultScope: {
					interfaceTypeRids: [],
					objectTypeIds: types.map((t) => t.id),
					objectTypeRids: rids,
				},
			});
		}

		if (method === "PUT" && rest === "/objectSets/entities") {
			const rids = typedSet(compile(b.objectSet)).map(({ t }) => t.rid);
			return json({ objectTypeRids: rids, linkTypeRids: referencedLinks(b.objectSet) });
		}

		if (
			method === "PUT" &&
			(rest === "/aggregate" || rest === "/aggregate-v2")
		) {
			return json({
				result: await aggregateObjectSet(
					b.objectSet,
					b.aggregation,
					rest === "/aggregate-v2",
				),
			});
		}

		if (method === "PUT" && rest === "/bulk-links") {
			const locator = (t: ObjectType, row: Row) => ({
				type: "objectLocatorV2",
				objectLocatorV2: {
					objectTypeRid: t.rid,
					objectPrimaryKey: {
						[`ri.ontology.main.property.${t.id}.${t.primaryKey}`]: cast(
							fieldOf(t, t.primaryKey) ?? t.fields[0],
							row[t.primaryKey],
						),
					},
				},
			});
			const results: Array<{
				objectIdentifier: unknown;
				links: Array<{
					linkSide: string;
					link: {
						linkTypeRid: string;
						objectSideA: unknown;
						objectSideB: unknown;
					};
				}>;
			}> = [];
			for (const request of Array.isArray(b.linksRequests)
				? b.linksRequests
				: []) {
				const identifiers =
					request?.objects?.type === "objects" &&
					Array.isArray(request.objects.objects)
						? request.objects.objects
						: [];
				for (const identifier of identifiers) {
					const located = identifier?.objectLocatorV2;
					const type = typeById(located?.objectTypeRid);
					const key = type
						? (located?.objectPrimaryKey?.[
								`ri.ontology.main.property.${type.id}.${type.primaryKey}`
							] ?? located?.objectPrimaryKey?.[type.primaryKey])
						: undefined;
					let found: Resolved | undefined;
					if (
						identifier?.type === "objectRid" &&
						typeof identifier.objectRid === "string"
					)
						found = await findByRid(identifier.objectRid);
					else if (type && key) {
						const [row] = await linkedRows(
							type,
							type.primaryKey,
							String(plain(key)),
						);
						if (row) found = { t: type, row };
					}
					if (!found) continue;
					const links: (typeof results)[number]["links"] = [];
					for (const directed of Array.isArray(request.directedLinkTypes)
						? request.directedLinkTypes
						: []) {
						const spec = findLink(directed.linkTypeRid);
						const resolved = spec ? resolvedLink(spec) : undefined;
						if (!spec || !resolved) continue;
						const { one, many } = resolved;
						if (directed.linkSide === "SOURCE" && found.t.rid === one.rid) {
							const key = found.row[spec.oneKey];
							if (key === "" || key == null) continue;
							for (const manyRow of await linkedRows(many, spec.manyKey, key))
								links.push({
									linkSide: "SOURCE",
									link: {
										linkTypeRid: directed.linkTypeRid,
										objectSideA: locator(one, found.row),
										objectSideB: locator(many, manyRow),
									},
								});
						}
						if (directed.linkSide === "TARGET" && found.t.rid === many.rid) {
							const key = found.row[spec.manyKey];
							if (key === "" || key == null) continue;
							for (const oneRow of await linkedRows(one, spec.oneKey, key))
								links.push({
									linkSide: "TARGET",
									link: {
										linkTypeRid: directed.linkTypeRid,
										objectSideA: locator(one, oneRow),
										objectSideB: locator(many, found.row),
									},
								});
						}
					}
					results.push({ objectIdentifier: identifier, links });
				}
			}
			const offset =
				typeof pageToken === "string" && /^\d+$/.test(pageToken)
					? Number(pageToken)
					: 0;
			return json({
				results: results.slice(offset, offset + pageSize),
				pageToken:
					offset + pageSize < results.length ? String(offset + pageSize) : null,
			});
		}

		if (method === "PUT" && rest === "/links") {
			const relation = b?.directedRelation;
			const spec = findLink(relation?.relationId);
			const resolved = spec ? resolvedLink(spec) : undefined;
			const identifiers = Array.isArray(b?.objectIdentifiers)
				? b.objectIdentifiers
				: [];
			const results = await Promise.all(
				identifiers.map(async (identifier: any) => {
					const found =
						identifier?.type === "objectRid"
							? await findByRid(identifier.objectRid)
							: undefined;
					if (!found || !spec || !resolved)
						return {
							type: "loaded",
							loaded: { objectIdentifier: identifier, links: [] },
						};
					const source = relation.linkSide === "SOURCE";
					const { one, many } = resolved;
					const from = source ? one : many;
					const to = source ? many : one;
					const fromKey = source ? spec.oneKey : spec.manyKey;
					const toKey = source ? spec.manyKey : spec.oneKey;
					const key = found.t.rid === from.rid ? found.row[fromKey] : "";
					const links = key
						? (await linkedRows(to, toKey, key)).map((row) => {
								const other = {
									type: "objectRid",
									objectRid: objectRid(to.id, row[to.primaryKey]),
								};
								return {
									linkTypeRid: linkRid(spec.id),
									objectSideA: source ? identifier : other,
									objectSideB: source ? other : identifier,
								};
							})
						: [];
					return {
						type: "loaded",
						loaded: { objectIdentifier: identifier, links },
					};
				}),
			);
			return json({
				results,
				totalLinks: results.reduce(
					(total: number, result: any) => total + result.loaded.links.length,
					0,
				),
				nextPageToken: null,
			});
		}

		if (rest.startsWith("/scroll")) {
			const seg = rest.split("/").filter(Boolean);
			const p = await pageObjectSet(
				b.objectSet,
				b.sort ?? [],
				pageSize,
				seg[1] === "next" || seg[2] === "next"
					? (b.scrollToken ?? b.pageToken ?? b.nextPageToken ?? null)
					: null,
				b.propertySet,
			);
			const locators = p.objects.map((object: any) => ({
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

		if (rest === "/suggest") {
			return json({ suggestions: await suggestObjectSet(b) });
		}

		return undefined;
	},
};

export const quiverObjectSetRequest: Service = {
	name: "quiver-object-set-request",
	prefix: "/quiver/api/object-set-service/v1/objectSets",
	handle: (ctx) => {
		if (ctx.method !== "POST" || ctx.path !== quiverObjectSetRequest.prefix) return undefined;
		return svc.handle({ ...ctx, path: `${prefix}/object-set-service/v1/objectSets` });
	},
};

export default svc;
