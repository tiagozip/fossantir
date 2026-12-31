import { conjureErrorResponse, invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";
import { execute } from "../query/executor";
import {
	and,
	col,
	type Expr,
	filter,
	lit,
	type MetricFn,
	not,
	or,
	type Plan,
} from "../query/plan";
import {
	loadObjectRows,
	objectRidsOfDefinition,
	objectSetPlans,
	objectSetResultTypes,
} from "./object-set-service";
import { internalObjectSet } from "./ontology-v2-object-sets";

type ObjectType = ReturnType<typeof objectSetResultTypes>[number];
type Row = Record<string, string>;
type Member = { t: ObjectType; row: Row };
type Scalar = string | number | boolean | null;
type Aggregation = {
	type: string;
	name?: string;
	field?: string;
	approximatePercentile?: number;
	percentile?: number;
};
type GroupBy = {
	type: string;
	field: string;
	ranges?: { startValue: number; endValue: number }[];
	fixedWidth?: number;
	value?: number;
	unit?: string;
	maxGroupCount?: number;
};
type Where = { type: string; [key: string]: unknown };

const prefix = "/api/v2/ontologies";
const objectRidPrefix = "ri.phonograph2-objects.main.object.";
const aggregationTypes = new Set([
	"count",
	"sum",
	"avg",
	"min",
	"max",
	"approximateDistinct",
	"exactDistinct",
	"approximatePercentile",
]);
const groupTypes = new Set(["exact", "ranges", "fixedWidth", "duration"]);
const numericTypes = new Set([
	"INTEGER",
	"LONG",
	"SHORT",
	"DOUBLE",
	"FLOAT",
	"DECIMAL",
]);
const durationUnits: Record<string, number> = {
	MILLISECONDS: 1,
	SECONDS: 1000,
	MINUTES: 60_000,
	HOURS: 3_600_000,
	DAYS: 86_400_000,
	WEEKS: 604_800_000,
};

const fieldType = (t: ObjectType, name: string) =>
	t.fields.find((field) => field.name === name)?.type;

const rawOf = (row: Row, name: string) => {
	const raw = row[name];
	return raw === undefined || raw === "" ? null : raw;
};

const numberOf = (member: Member, name: string) => {
	const raw = rawOf(member.row, name);
	if (raw === null) return undefined;
	const n = Number(raw);
	return Number.isNaN(n) ? undefined : n;
};

const timeOf = (member: Member, name: string) => {
	const raw = rawOf(member.row, name);
	if (raw === null) return undefined;
	const ms = Date.parse(raw.replace(" ", "T"));
	return Number.isNaN(ms) ? undefined : ms;
};

const scalarOf = (member: Member, name: string): Scalar => {
	const type = fieldType(member.t, name);
	const raw = rawOf(member.row, name);
	if (raw === null) return null;
	if (type && numericTypes.has(type)) return numberOf(member, name) ?? null;
	if (type === "BOOLEAN") return raw.toLowerCase() === "true";
	return raw;
};

const normalize = (type: string | undefined, value: unknown): Scalar => {
	if (value === null || value === undefined) return null;
	if (type && numericTypes.has(type)) {
		const n = Number(value);
		return Number.isNaN(n) ? null : n;
	}
	if (type === "BOOLEAN") return String(value).toLowerCase() === "true";
	if (type === "TIMESTAMP" || type === "DATE") {
		const ms = typeof value === "number" ? value : Date.parse(String(value));
		return Number.isNaN(ms) ? null : ms;
	}
	return String(value);
};

const termsOf = (text: string) =>
	text.toLowerCase().split(/\s+/).filter(Boolean);

const evaluate = (member: Member, where: Where | undefined): boolean => {
	if (!where) return true;
	const name = typeof where.field === "string" ? where.field : "";
	const type = fieldType(member.t, name);
	const raw = rawOf(member.row, name);
	const actual = type === undefined ? null : scalarOf(member, name);
	switch (where.type) {
		case "and":
			return ((where.whereClauses as Where[] | undefined) ?? []).every(
				(clause) => evaluate(member, clause),
			);
		case "or":
			return ((where.whereClauses as Where[] | undefined) ?? []).some(
				(clause) => evaluate(member, clause),
			);
		case "not":
			return !evaluate(member, where.whereClause as Where);
		case "isNull":
			return (raw === null) === Boolean(where.value);
		case "eq":
			return actual !== null && actual === normalize(type, where.value);
		case "gt":
		case "gte":
		case "lt":
		case "lte": {
			const target = normalize(type, where.value);
			if (actual === null || target === null) return false;
			if (where.type === "gt") return actual > target;
			if (where.type === "gte") return actual >= target;
			if (where.type === "lt") return actual < target;
			return actual <= target;
		}
		case "in":
			return (
				actual !== null &&
				((where.values as unknown[] | undefined) ?? [])
					.map((value) => normalize(type, value))
					.includes(actual)
			);
		case "startsWith":
			return (
				(raw?.startsWith(String(where.value ?? "")) ?? false)
			);
		case "containsAnyTerm": {
			const words = termsOf(raw ?? "");
			return termsOf(String(where.value ?? "")).some((term) =>
				words.includes(term),
			);
		}
		case "containsAllTerms": {
			const words = termsOf(raw ?? "");
			return termsOf(String(where.value ?? "")).every((term) =>
				words.includes(term),
			);
		}
		case "containsAllTermsInOrder": {
			const words = termsOf(raw ?? "").join(" ");
			let cursor = 0;
			for (const term of termsOf(String(where.value ?? ""))) {
				const at = words.indexOf(term, cursor);
				if (at < 0) return false;
				cursor = at + term.length;
			}
			return true;
		}
		default:
			return false;
	}
};

const whereFields = (where: Where | undefined): string[] => {
	if (!where) return [];
	if (typeof where.field === "string") return [where.field];
	const nested = [
		...((where.whereClauses as Where[] | undefined) ?? []),
		...(where.whereClause ? [where.whereClause as Where] : []),
	];
	return nested.flatMap(whereFields);
};

const metricOf = (aggregation: Aggregation, members: Member[]) => {
	const field = aggregation.field ?? "";
	const numbers = () =>
		members.flatMap((member) => {
			const n = numberOf(member, field);
			return n === undefined ? [] : [n];
		});
	switch (aggregation.type) {
		case "count":
			return members.length;
		case "sum":
			return numbers().reduce((total, n) => total + n, 0);
		case "avg": {
			const values = numbers();
			return values.length
				? values.reduce((total, n) => total + n, 0) / values.length
				: null;
		}
		case "min": {
			const values = numbers();
			return values.length ? values.reduce((a, b) => Math.min(a, b)) : null;
		}
		case "max": {
			const values = numbers();
			return values.length ? values.reduce((a, b) => Math.max(a, b)) : null;
		}
		case "approximateDistinct":
		case "exactDistinct":
			return new Set(
				members.flatMap((member) => {
					const raw = rawOf(member.row, field);
					return raw === null ? [] : [raw];
				}),
			).size;
		case "approximatePercentile": {
			const sorted = numbers().sort((a, b) => a - b);
			if (!sorted.length) return null;
			const p = aggregation.approximatePercentile ?? aggregation.percentile ?? 0.5;
			const rank = Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length)));
			return sorted[rank - 1];
		}
		default:
			return null;
	}
};

type GroupKey = { id: string; value: unknown };

const keysOf = (dim: GroupBy, member: Member): GroupKey[] => {
	if (dim.type === "exact") {
		const value = scalarOf(member, dim.field);
		return [{ id: JSON.stringify(value), value }];
	}
	if (dim.type === "fixedWidth") {
		const n = numberOf(member, dim.field);
		const width = dim.fixedWidth ?? 0;
		if (n === undefined || width <= 0) return [];
		const start = Math.floor(n / width) * width;
		return [{ id: String(start), value: start }];
	}
	if (dim.type === "ranges") {
		const n = numberOf(member, dim.field);
		if (n === undefined) return [];
		return (dim.ranges ?? [])
			.filter((range) => n >= range.startValue && n < range.endValue)
			.map((range) => ({
				id: `${range.startValue}:${range.endValue}`,
				value: { startValue: range.startValue, endValue: range.endValue },
			}));
	}
	const ms = timeOf(member, dim.field);
	const width = (durationUnits[String(dim.unit).toUpperCase()] ?? 0) * (dim.value ?? 0);
	if (ms === undefined || width <= 0) return [];
	const start = Math.floor(ms / width) * width;
	return [{ id: String(start), value: new Date(start).toISOString() }];
};

const compareValues = (a: unknown, b: unknown) => {
	if (a === b) return 0;
	if (a === null || a === undefined) return -1;
	if (b === null || b === undefined) return 1;
	if (typeof a === "number" && typeof b === "number") return a - b;
	if (typeof a === "object" && typeof b === "object") {
		const left = a as Record<string, number>;
		const right = b as Record<string, number>;
		return (left.startValue ?? 0) - (right.startValue ?? 0);
	}
	return String(a).localeCompare(String(b));
};

const groupsOf = (dims: GroupBy[], members: Member[]) => {
	const groups = new Map<string, { group: Record<string, unknown>; members: Member[] }>();
	for (const member of members) {
		const combos = dims.reduce<{ ids: string[]; group: Record<string, unknown> }[]>(
			(partials, dim) =>
				partials.flatMap((partial) =>
					keysOf(dim, member).map((key) => ({
						ids: [...partial.ids, key.id],
						group: { ...partial.group, [dim.field]: key.value },
					})),
				),
			[{ ids: [], group: {} }],
		);
		for (const combo of combos) {
			const id = JSON.stringify(combo.ids);
			const entry = groups.get(id) ?? { group: combo.group, members: [] };
			entry.members.push(member);
			groups.set(id, entry);
		}
	}
	return [...groups.values()].sort((a, b) => {
		for (const dim of dims) {
			const order = compareValues(a.group[dim.field], b.group[dim.field]);
			if (order !== 0) return order;
		}
		return 0;
	});
};

const limitOf = (dims: GroupBy[]) => {
	const limits = dims
		.map((dim) => dim.maxGroupCount)
		.filter((limit): limit is number => typeof limit === "number");
	return limits.length ? Math.min(...limits) : undefined;
};

const aggregate = (
	members: Member[],
	aggregations: Aggregation[],
	dims: GroupBy[],
	where: Where | undefined,
) => {
	const matched = members.filter((member) => evaluate(member, where));
	const metricsFor = (rows: Member[]) =>
		aggregations.map((aggregation) => ({
			name: aggregation.name ?? aggregation.type,
			value: metricOf(aggregation, rows),
		}));
	if (!dims.length)
		return { excludedItems: 0, data: [{ group: {}, metrics: metricsFor(matched) }] };
	const groups = groupsOf(dims, matched);
	const limit = limitOf(dims);
	const kept =
		limit === undefined
			? groups
			: [...groups]
					.sort((a, b) => b.members.length - a.members.length)
					.slice(0, limit)
					.sort((a, b) => {
						for (const dim of dims) {
							const order = compareValues(a.group[dim.field], b.group[dim.field]);
							if (order !== 0) return order;
						}
						return 0;
					});
	const excludedItems = groups
		.filter((group) => !kept.includes(group))
		.reduce((total, group) => total + group.members.length, 0);
	return {
		excludedItems,
		data: kept.map(({ group, members: rows }) => ({
			group,
			metrics: metricsFor(rows),
		})),
	};
};

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const timeTypes = new Set(["TIMESTAMP", "DATE"]);

const whereExpr = (t: ObjectType, where: Where | undefined): Expr | undefined => {
	if (!where) return { op: "true" };
	const nested = (clauses: Where[] | undefined) => {
		const parts = (clauses ?? []).map((clause) => whereExpr(t, clause));
		return parts.every((part): part is Expr => part !== undefined)
			? parts
			: undefined;
	};
	if (where.type === "and" || where.type === "or") {
		const parts = nested(where.whereClauses as Where[] | undefined);
		if (!parts) return undefined;
		return where.type === "and" ? and(...parts) : or(...parts);
	}
	if (where.type === "not") {
		const inner = whereExpr(t, where.whereClause as Where);
		return inner && not(inner);
	}
	const name = typeof where.field === "string" ? where.field : "";
	const type = fieldType(t, name)?.toUpperCase();
	if (!type) return undefined;
	const column = col(name);
	const subject: Expr = timeTypes.has(type) ? { op: "epochMs", arg: column } : column;
	const literalOf = (value: unknown): Expr | undefined => {
		const target = normalize(type, value);
		return target === null ? undefined : lit(target);
	};
	if (where.type === "isNull") {
		const nullCheck: Expr = { op: "isNull", arg: column };
		return where.value ? nullCheck : not(nullCheck);
	}
	if (["eq", "gt", "gte", "lt", "lte"].includes(where.type)) {
		const right = literalOf(where.value);
		if (!right) return { op: "false" };
		return {
			op: where.type as "eq" | "gt" | "gte" | "lt" | "lte",
			left: subject,
			right,
		};
	}
	if (where.type === "in") {
		const values = ((where.values as unknown[] | undefined) ?? [])
			.map((value) => normalize(type, value))
			.filter((value): value is string | number | boolean => value !== null);
		return values.length ? { op: "in", arg: subject, values } : { op: "false" };
	}
	if (where.type === "startsWith")
		return {
			op: "regex",
			arg: column,
			pattern: `^${escapeRegex(String(where.value ?? ""))}`,
		};
	return undefined;
};

const dimExpr = (t: ObjectType, dim: GroupBy): Expr | undefined => {
	const type = fieldType(t, dim.field)?.toUpperCase();
	if (!type) return undefined;
	if (dim.type === "exact") return col(dim.field);
	if (dim.type === "fixedWidth") {
		const width = dim.fixedWidth ?? 0;
		if (width <= 0 || !numericTypes.has(type)) return undefined;
		return { op: "bucket", arg: col(dim.field), width };
	}
	if (dim.type === "duration") {
		const width =
			(durationUnits[String(dim.unit).toUpperCase()] ?? 0) * (dim.value ?? 0);
		if (width <= 0 || !timeTypes.has(type)) return undefined;
		return {
			op: "bucket",
			arg: { op: "epochMs", arg: col(dim.field) },
			width,
		};
	}
	return undefined;
};

const metricSpecOf = (
	t: ObjectType,
	aggregation: Aggregation,
	index: number,
): { name: string; fn: MetricFn; expr?: Expr } | undefined => {
	const name = `m${index}`;
	if (aggregation.type === "count") return { name, fn: "count" };
	const field = aggregation.field ?? "";
	const type = fieldType(t, field)?.toUpperCase();
	if (!type) return undefined;
	if (
		aggregation.type === "exactDistinct" ||
		aggregation.type === "approximateDistinct"
	)
		return { name, fn: "countDistinct", expr: col(field) };
	if (!numericTypes.has(type)) return undefined;
	const fn = ({ sum: "sum", avg: "avg", min: "min", max: "max" } as const)[
		aggregation.type as "sum" | "avg" | "min" | "max"
	];
	return fn ? { name, fn, expr: col(field) } : undefined;
};

const groupValueOf = (t: ObjectType, dim: GroupBy, raw: unknown) => {
	if (raw === null || raw === undefined) return null;
	if (dim.type === "duration") return new Date(Number(raw)).toISOString();
	if (dim.type === "fixedWidth") return Number(raw);
	const type = fieldType(t, dim.field)?.toUpperCase();
	const text = String(raw);
	if (type === "TIMESTAMP" && /^\d{4}-\d\d-\d\d \d\d:\d\d/.test(text))
		return `${text.replace(" ", "T")}Z`;
	if (type && numericTypes.has(type)) return Number(raw);
	if (type === "BOOLEAN") return text.toLowerCase() === "true";
	return text;
};

const sqlAggregate = async (
	definition: unknown,
	aggregations: Aggregation[],
	dims: GroupBy[],
	where: Where | undefined,
) => {
	const parts = objectSetPlans(definition);
	if (!parts.length) return undefined;
	const { t } = parts[0];
	const fieldsUsed = [
		...dims.map((dim) => dim.field),
		...aggregations.flatMap((a) => (a.field ? [a.field] : [])),
		...whereFields(where),
	];
	if (
		parts.some((part) =>
			fieldsUsed.some(
				(name) =>
					fieldType(part.t, name)?.toUpperCase() !==
					fieldType(t, name)?.toUpperCase(),
			),
		)
	)
		return undefined;
	const present = and(
		...dims.flatMap((dim): Expr[] =>
			dim.type === "exact" ? [] : [not({ op: "isNull", arg: col(dim.field) })],
		),
	);
	const projected: Plan[] = [];
	const specs = aggregations.map((aggregation, index) =>
		metricSpecOf(t, aggregation, index),
	);
	if (specs.some((spec) => !spec)) return undefined;
	for (const part of parts) {
		const condition = whereExpr(part.t, where);
		const groups = dims.map((dim) => dimExpr(part.t, dim));
		const metrics = aggregations.map((aggregation, index) =>
			metricSpecOf(part.t, aggregation, index),
		);
		if (
			!condition ||
			groups.some((group) => !group) ||
			metrics.some((metric) => !metric)
		)
			return undefined;
		projected.push({
			kind: "project",
			input: filter(part.plan, and(condition, present)),
			columns: [
				{ name: "_one", expr: lit(1) },
				...(groups as Expr[]).map((expr, i) => ({ name: `g${i}`, expr })),
				...metrics.map((metric, i) => ({
					name: `v${i}`,
					expr: metric?.expr ?? lit(1),
				})),
			],
		});
	}
	const input = projected.reduce(
		(left, right): Plan => ({
			kind: "setOp",
			left,
			right,
			operation: "UNION",
		}),
	);
	const groups = dims.map((_, i) => col(`g${i}`));
	const metricList = [
		{ name: "count", fn: "count" as MetricFn },
		...specs.map((spec, i) => ({
			name: `m${i}`,
			fn: spec?.fn as MetricFn,
			...(spec?.fn === "count" ? {} : { expr: col(`v${i}`) }),
		})),
	];
	const valuesOf = (pick: (name: string) => unknown) =>
		aggregations.map((aggregation, index) => {
			const value = pick(`m${index}`);
			if (aggregation.type === "sum")
				return value === null || value === undefined ? 0 : Number(value);
			return value === null || value === undefined ? null : Number(value);
		});
	if (!dims.length) {
		const result = await execute({
			kind: "aggregate",
			input,
			groupBy: [],
			metrics: metricList,
		});
		const row = result.rows[0] ?? [];
		const at = new Map(result.columns.map((c, i) => [c.name, i]));
		return {
			excludedItems: 0,
			data: [
				{
					group: {},
					metrics: valuesOf((name) => row[at.get(name) as number]).map((value, index) => ({
						name: aggregations[index].name ?? aggregations[index].type,
						value,
					})),
				},
			],
		};
	}
	const limit = limitOf(dims);
	const grouped: Plan = {
		kind: "aggregate",
		input,
		groupBy: (groups as Expr[]).map((expr, index) => ({
			name: `g${index}`,
			expr,
		})),
		metrics: metricList,
	};
	const ordered: Plan =
		limit === undefined
			? grouped
			: {
					kind: "limit",
					input: {
						kind: "sort",
						input: grouped,
						keys: [{ expr: col("count"), desc: true }],
					},
					limit,
				};
	const [result, total] = await Promise.all([
		execute(ordered, { maxRows: limit === undefined ? 100_000 : 0 }),
		limit === undefined
			? Promise.resolve(undefined)
			: execute({
					kind: "aggregate",
					input,
					groupBy: [],
					metrics: [{ name: "count", fn: "count" }],
				}),
	]);
	const index = new Map(result.columns.map((c, i) => [c.name, i]));
	const data = result.rows.map((row) => ({
		count: Number(row[index.get("count") as number] ?? 0),
		group: Object.fromEntries(
			dims.map((dim, i) => [
				dim.field,
				groupValueOf(t, dim, row[index.get(`g${i}`) as number]),
			]),
		),
		metrics: valuesOf((name) => row[index.get(name) as number]).map(
			(value, i) => ({
				name: aggregations[i].name ?? aggregations[i].type,
				value,
			}),
		),
	}));
	data.sort((a, b) => {
		for (const dim of dims) {
			const order = compareValues(a.group[dim.field], b.group[dim.field]);
			if (order !== 0) return order;
		}
		return 0;
	});
	const kept = data.reduce((sum, item) => sum + item.count, 0);
	return {
		excludedItems: total ? Number(total.rows[0]?.[0] ?? 0) - kept : 0,
		data: data.map(({ group, metrics: values }) => ({
			group,
			metrics: values,
		})),
	};
};

const validAggregations = (value: unknown): value is Aggregation[] =>
	Array.isArray(value) &&
	value.every(
		(item) =>
			item &&
			typeof item === "object" &&
			aggregationTypes.has((item as Aggregation).type) &&
			((item as Aggregation).type === "count" ||
				typeof (item as Aggregation).field === "string"),
	);

const validGroups = (value: unknown): value is GroupBy[] =>
	Array.isArray(value) &&
	value.every(
		(item) =>
			item &&
			typeof item === "object" &&
			groupTypes.has((item as GroupBy).type) &&
			typeof (item as GroupBy).field === "string",
	);

const membersOf = async (definition: unknown, types: ObjectType[]) => {
	const rids = await objectRidsOfDefinition(definition);
	const rows = await loadObjectRows(rids);
	return rids.flatMap((rid): Member[] => {
		const row = rows.get(rid);
		const t = types.find((item) =>
			rid.startsWith(`${objectRidPrefix}${item.id}.`),
		);
		return row && t ? [{ t, row }] : [];
	});
};

type Body = { aggregation?: unknown; groupBy?: unknown; where?: Where; objectSet?: unknown };

const validateBody = (body: Body) => {
	if (!validAggregations(body?.aggregation))
		return invalidArgument("InvalidAggregationRequest", {
			reason: "aggregation must be a list of supported aggregations with a field",
		});
	if (body.groupBy !== undefined && !validGroups(body.groupBy))
		return invalidArgument("InvalidGroupByRequest", {
			reason: "groupBy must be a list of supported groupings with a field",
		});
	return undefined;
};

const handleObjectTypeAggregate = async (
	ont: string,
	type: string,
	body: Body,
) => {
	const invalid = validateBody(body);
	if (invalid) return invalid;
	const definition = { type: "base", base: { objectTypeId: type } };
	const types = objectSetResultTypes(definition);
	if (!types.length)
		return conjureErrorResponse("NOT_FOUND", "ObjectTypeNotFound", {
			ontology: ont,
			objectType: type,
		});
	const unknown = [
		...(body.aggregation as Aggregation[]).map((item) => item.field),
		...((body.groupBy as GroupBy[] | undefined) ?? []).map((dim) => dim.field),
		...whereFields(body.where),
	].filter(
		(name): name is string =>
			typeof name === "string" && !types[0].fields.some((field) => field.name === name),
	);
	if (unknown.length)
		return invalidArgument("PropertiesNotFound", { properties: unknown });
	const pushed = await sqlAggregate(
		definition,
		body.aggregation,
		(body.groupBy as GroupBy[] | undefined) ?? [],
		body.where,
	);
	if (pushed) return json(pushed);
	const members = await membersOf(definition, types);
	return json(
		aggregate(
			members,
			body.aggregation,
			(body.groupBy as GroupBy[] | undefined) ?? [],
			body.where,
		),
	);
};

const handleObjectSetAggregate = async (body: Body) => {
	const invalid = validateBody(body);
	if (invalid) return invalid;
	if (!body.objectSet || typeof body.objectSet !== "object")
		return invalidArgument("InvalidObjectSetRequest", {
			reason: "objectSet is required",
		});
	const resolved = await internalObjectSet(body.objectSet);
	if ("error" in resolved) return resolved.error;
	const objectSet = resolved.set;
	const types = objectSetResultTypes(objectSet);
	const pushed = await sqlAggregate(
		objectSet,
		body.aggregation as Aggregation[],
		(body.groupBy as GroupBy[] | undefined) ?? [],
		body.where,
	);
	if (pushed) return json(pushed);
	const members = await membersOf(objectSet, types);
	return json(
		aggregate(
			members,
			body.aggregation,
			(body.groupBy as GroupBy[] | undefined) ?? [],
			body.where,
		),
	);
};

const svc: Service = {
	name: "ontology-v2-aggregate",
	prefix,
	handle: async (ctx) => {
		if (ctx.method !== "POST") return undefined;
		const objectMatch = ctx.path.match(
			/^\/api\/v2\/ontologies\/([^/]+)\/objects\/([^/]+)\/aggregate$/,
		);
		if (objectMatch) {
			const body = await ctx.body();
			return handleObjectTypeAggregate(
				decodeURIComponent(objectMatch[1]),
				decodeURIComponent(objectMatch[2]),
				body,
			);
		}
		const setMatch = ctx.path.match(
			/^\/api\/v2\/ontologies\/([^/]+)\/objectSets\/aggregate$/,
		);
		if (setMatch) return handleObjectSetAggregate(await ctx.body());
		return undefined;
	},
};

export default svc;
