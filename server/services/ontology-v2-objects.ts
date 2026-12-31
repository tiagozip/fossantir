import { randomUUID } from "node:crypto";
import { assertAccess, READ } from "../lib/access";
import { geometryValue } from "../lib/geo-writeback";
import { compileGeoCheck, geoQueryTypes } from "../lib/geo-filter";
import type { Field } from "../lib/store";
import { noteFilteredColumns, objectScan } from "../lib/object-store";
import { execute } from "../query/executor";
import {
	and,
	col,
	type Expr,
	filter,
	lit,
	not,
	or,
} from "../query/plan";
import { json, type Service } from "../router";
import { objectTypes } from "./phonograph2-objects";

type ObjectType = ReturnType<typeof objectTypes>[number];
type Row = Record<string, string>;
type Where = { type?: string; field?: string; value?: unknown; propertyIdentifier?: unknown };
type Order = { field: string; desc: boolean }[];

const prefix = "/api/v2/ontologies";
const maxPageSize = 10_000;
const defaultPageSize = 1_000;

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

const failure = (error: ApiError) =>
	json(
		{
			errorCode: error.errorCode,
			errorName: error.errorName,
			errorInstanceId: randomUUID(),
			parameters: error.parameters,
		},
		{ status: error.status },
	);

const invalid = (errorName: string, parameters: Record<string, unknown> = {}) =>
	new ApiError(400, "INVALID_ARGUMENT", errorName, parameters);

const objectRid = (typeId: string, pk: string) =>
	`ri.phonograph2-objects.main.object.${typeId}.${encodeURIComponent(pk)}`;

const kindOf = (field: Field) => {
	const type = field.type.toUpperCase();
	if (["INTEGER", "SHORT", "BYTE"].includes(type)) return "integer";
	if (type === "LONG") return "long";
	if (["DOUBLE", "FLOAT"].includes(type)) return "double";
	if (type === "DECIMAL") return "decimal";
	if (type === "BOOLEAN") return "boolean";
	if (type === "DATE") return "date";
	if (type === "TIMESTAMP") return "timestamp";
	return "string";
};

const fieldOf = (t: ObjectType, name: unknown) => {
	const plain =
		typeof name === "string" ? name.replace(/^properties\./, "") : "";
	const field = t.fields.find((f) => f.name === plain);
	if (!field)
		throw invalid("PropertiesNotFound", { properties: [String(name)] });
	return field;
};

const literalOf = (field: Field, raw: unknown) => {
	if (raw === null || raw === undefined) return undefined;
	const kind = kindOf(field);
	if (["integer", "long", "double", "decimal"].includes(kind)) {
		const value = Number(raw);
		if (Number.isNaN(value))
			throw invalid("InvalidPropertyValue", { propertyBaseType: kind });
		return value;
	}
	if (kind === "boolean") return String(raw).toLowerCase() === "true";
	return String(raw);
};

const termText = (value: unknown) =>
	typeof value === "object" && value !== null
		? String((value as { term?: unknown }).term ?? "")
		: String(value ?? "");

const stringFields = (t: ObjectType) =>
	t.fields.filter((f) => kindOf(f) === "string");

const missing = (field: Field): Expr =>
	kindOf(field) === "string"
		? not({ op: "notEmpty", arg: col(field.name) })
		: { op: "isNull", arg: col(field.name) };

const textTargets = (t: ObjectType, name: unknown) =>
	!name || name === "*" ? stringFields(t) : [fieldOf(t, name)];

const containsOf = (field: Field, value: string): Expr => ({
	op: "contains",
	arg: col(field.name),
	value,
});

const whereExpr = async (t: ObjectType, node: Where | undefined, branch?: string): Promise<Expr> => {
	if (!node || typeof node !== "object" || !node.type) return { op: "true" };
	const { type, value } = node;
	if (type === "and" || type === "or") {
		if (!Array.isArray(value)) throw invalid("InvalidArgument");
		const parts = await Promise.all(value.map((child) => whereExpr(t, child, branch)));
		return type === "and" ? and(...parts) : or(...parts);
	}
	if (type === "not") return not(await whereExpr(t, value as Where, branch));
	if (geoQueryTypes.has(type)) {
		const check = compileGeoCheck(t, node, invalid);
		const result = await execute(objectScan(t, branch), { maxRows: 0 });
		const primary = fieldOf(t, t.primaryKey);
		const values = rowsOf(t, result.columns, result.rows)
			.filter(check)
			.map((row) => literalOf(primary, row[t.primaryKey]))
			.filter((value): value is string | number | boolean => value !== undefined);
		return values.length ? { op: "in", arg: col(t.primaryKey), values } : { op: "false" };
	}
	if (type === "containsAnyTerm" || type === "containsAllTerms") {
		const terms = termText(value).split(/\s+/).filter(Boolean);
		if (!terms.length) return { op: "true" };
		const join = type === "containsAnyTerm" ? or : and;
		return or(
			...textTargets(t, node.field).map((field) =>
				join(...terms.map((term) => containsOf(field, term))),
			),
		);
	}
	if (type === "containsAllTermsInOrder") {
		const phrase = termText(value).trim();
		if (!phrase) return { op: "true" };
		return or(
			...textTargets(t, node.field).map((field) => containsOf(field, phrase)),
		);
	}
	const field = fieldOf(t, node.field);
	if (type === "isNull")
		return value === false ? not(missing(field)) : missing(field);
	if (type === "eq" || type === "neq") {
		const literal = literalOf(field, value);
		const match: Expr =
			literal === undefined
				? missing(field)
				: { op: "eq", left: col(field.name), right: lit(literal) };
		return type === "eq" ? match : not(match);
	}
	if (type === "lt" || type === "lte" || type === "gt" || type === "gte") {
		const literal = literalOf(field, value);
		if (literal === undefined) throw invalid("InvalidPropertyValue");
		return { op: type, left: col(field.name), right: lit(literal) };
	}
	if (type === "in") {
		if (!Array.isArray(value)) throw invalid("InvalidArgument");
		const values = value
			.map((item) => literalOf(field, item))
			.filter((item): item is string | number | boolean => item !== undefined);
		return values.length
			? { op: "in", arg: col(field.name), values }
			: { op: "false" };
	}
	if (type === "contains" || type === "startsWith") {
		if (kindOf(field) !== "string") throw invalid("InvalidArgument");
		return { op: type, arg: col(field.name), value: String(value ?? "") };
	}
	throw invalid("UnsupportedFilter", { type });
};

const orderKeys = (t: ObjectType, order: Order) => [
	...order.map(({ field, desc }) => ({
		expr: col(fieldOf(t, field).name),
		desc,
	})),
	{ expr: col(t.primaryKey), desc: false },
];

const parseOrderQuery = (raw: string | null): Order =>
	(raw ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter(Boolean)
		.map((item) => {
			const [field, direction = "asc"] = item.split(":");
			return { field, desc: direction.toLowerCase() === "desc" };
		});

const parseOrderBody = (orderBy: unknown): Order => {
	const fields = (orderBy as { fields?: unknown[] } | undefined)?.fields;
	if (!Array.isArray(fields)) return [];
	return fields.map((item) => {
		const entry = item as { field?: string; direction?: string };
		return {
			field: String(entry.field ?? ""),
			desc: String(entry.direction ?? "asc").toLowerCase() === "desc",
		};
	});
};

const offsetOf = (token: unknown) => {
	if (token === undefined || token === null || token === "") return 0;
	try {
		const match = /^o:(\d+)$/.exec(atob(String(token)));
		if (match) return Number(match[1]);
	} catch {}
	throw invalid("InvalidPageToken");
};

const sizeOf = (raw: unknown) => {
	if (raw === undefined || raw === null || raw === "") return defaultPageSize;
	const size = Number(raw);
	if (!Number.isInteger(size) || size < 1)
		throw invalid("InvalidPageSize", { pageSize: raw });
	return Math.min(size, maxPageSize);
};

const jsonValue = (field: Field, raw: string | undefined) => {
	if (raw === undefined || raw === "") return undefined;
	if (["GEOSHAPE", "GEOPOINT", "GEOHASH"].includes(field.type.toUpperCase())) return geometryValue(raw, field.type) ?? raw;
	const kind = kindOf(field);
	if (kind === "integer" || kind === "double") {
		const value = Number(raw);
		return Number.isNaN(value) ? undefined : value;
	}
	if (kind === "boolean") return raw.toLowerCase() === "true";
	return raw;
};

const shape = (
	t: ObjectType,
	row: Row,
	select: Field[] | undefined,
	excludeRid: boolean,
) => {
	const pk = row[t.primaryKey] ?? "";
	const out: Record<string, unknown> = {};
	if (!excludeRid) out.__rid = objectRid(t.id, pk);
	out.__primaryKey = jsonValue(fieldOf(t, t.primaryKey), pk) ?? pk;
	out.__apiName = t.id;
	for (const field of select ?? t.fields) {
		const value = jsonValue(field, row[field.name]);
		if (value !== undefined) out[field.name] = value;
	}
	return out;
};

const selectOf = (t: ObjectType, names: string[]) =>
	names.length ? names.map((name) => fieldOf(t, name)) : undefined;

const rowsOf = (
	t: ObjectType,
	columns: { name: string }[],
	values: unknown[][],
) =>
	values.map(
		(cells): Row =>
			Object.fromEntries(
				columns.map((column, i) => {
					const field = t.fields.find((f) => f.name === column.name);
					const cell = cells[i];
					if (cell === null || cell === undefined) return [column.name, ""];
					const text = String(cell);
					const stamped =
						field &&
						kindOf(field) === "timestamp" &&
						/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(text)
							? `${text.replace(" ", "T")}Z`
							: text;
					return [column.name, stamped];
				}),
			),
	);

const countOf = async (t: ObjectType, expr: Expr, branch?: string) => {
	noteFilteredColumns(t, expr);
	const result = await execute({
		kind: "aggregate",
		input: filter(objectScan(t, branch), expr),
		groupBy: [],
		metrics: [{ name: "count", fn: "count" }],
	});
	return Number(result.rows[0]?.[0] ?? 0);
};

const fetchRows = async (
	t: ObjectType,
	expr: Expr,
	keys: ReturnType<typeof orderKeys>,
	limit: number,
	offset: number,
	branch?: string,
) => {
	const result = await execute(
		{
			kind: "limit",
			input: {
				kind: "sort",
				input: filter(objectScan(t, branch), expr),
				keys,
			},
			limit,
			offset,
		},
		{ maxRows: 0 },
	);
	return rowsOf(t, result.columns, result.rows);
};

const page = async (
	t: ObjectType,
	options: {
		expr: Expr;
		order: Order;
		select: string[];
		pageSize: unknown;
		pageToken: unknown;
		excludeRid: boolean;
		branch?: string;
	},
) => {
	const size = sizeOf(options.pageSize);
	const offset = offsetOf(options.pageToken);
	const select = selectOf(t, options.select);
	const keys = orderKeys(t, options.order);
	const [total, rows] = await Promise.all([
		countOf(t, options.expr, options.branch),
		fetchRows(t, options.expr, keys, size, offset, options.branch),
	]);
	const end = offset + rows.length;
	return {
		data: rows.map((row) => shape(t, row, select, options.excludeRid)),
		nextPageToken:
			end < total && rows.length ? btoa(`o:${end}`) : undefined,
		totalCount: String(total),
	};
};

const listOf = (url: URL, key: string) =>
	url.searchParams
		.getAll(key)
		.flatMap((value) => value.split(","))
		.map((value) => value.trim())
		.filter(Boolean);

const boolOf = (value: unknown) => value === true || value === "true";

const svc: Service = {
	name: "ontology-v2-objects",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const parts = path
			.slice(prefix.length)
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);
		if (parts.length < 3 || parts.length > 4 || parts[1] !== "objects")
			return undefined;
		const [, , typeName, third] = parts;
		const isSearch = third === "search";
		const isCount = third === "count";
		const reads = method === "GET" && !isSearch && !isCount;
		const posts = method === "POST" && (isSearch || isCount) && parts.length === 4;
		if (!reads && !posts) return undefined;
		const branch = url.searchParams.get("branch") ?? undefined;
		try {
			const t = objectTypes().find(
				(type) => type.id === typeName || type.rid === typeName,
			);
			if (!t)
				throw new ApiError(404, "NOT_FOUND", "ObjectTypeNotFound", {
					objectType: typeName,
				});
			await assertAccess(t.rid, READ);
			const excludeRid = boolOf(url.searchParams.get("excludeRid"));
			if (reads && parts.length === 3)
				return json(
					await page(t, {
						expr: { op: "true" },
						order: parseOrderQuery(url.searchParams.get("orderBy")),
						select: listOf(url, "select"),
						pageSize: url.searchParams.get("pageSize"),
						pageToken: url.searchParams.get("pageToken"),
						excludeRid,
						branch,
					}),
				);
			if (reads) {
				const pkField = fieldOf(t, t.primaryKey);
				const literal =
					kindOf(pkField) !== "string" && Number.isNaN(Number(third))
						? undefined
						: literalOf(pkField, third);
				const [row] =
					literal === undefined
						? []
						: await fetchRows(
								t,
								{ op: "eq", left: col(pkField.name), right: lit(literal) },
								orderKeys(t, []),
								1,
								0,
								branch,
							);
				if (!row)
					throw new ApiError(404, "NOT_FOUND", "ObjectNotFound", {
						objectType: t.id,
						primaryKey: third,
					});
				return json(shape(t, row, selectOf(t, listOf(url, "select")), excludeRid));
			}
			const request = ((await body()) ?? {}) as Record<string, unknown>;
			const expr = await whereExpr(t, request.where as Where | undefined, branch);
			if (isCount)
				return json({ count: String(await countOf(t, expr, branch)) });
			return json(
				await page(t, {
					expr,
					order: parseOrderBody(request.orderBy),
					select: Array.isArray(request.select)
						? request.select.map(String)
						: [],
					pageSize: request.pageSize,
					pageToken: request.pageToken,
					excludeRid: boolOf(request.excludeRid),
					branch,
				}),
			);
		} catch (error) {
			if (error instanceof ApiError) return failure(error);
			throw error;
		}
	},
};

export default svc;
