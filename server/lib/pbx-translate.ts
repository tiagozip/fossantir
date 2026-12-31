import { completionChunks } from "./llm-completion";
import { safeRegex } from "./safe-regex";
import { findModel, findModelByRid } from "./llm-providers";
import { execute } from "../query/executor";
import {
	and,
	col,
	type Expr,
	filter,
	limit,
	lit,
	type MetricFn,
	not,
	or,
	type OverFn,
	type Plan,
	scan,
} from "../query/plan";

type Raw = Record<string, unknown>;

type Val =
	| { t: "dataset"; rid: string }
	| { t: "transform"; id: string }
	| { t: "column"; name: string }
	| { t: "literal"; value: string | number | boolean | null }
	| { t: "call"; call: Raw }
	| { t: "enum"; value: string }
	| { t: "sort"; columns: { name: string; desc: boolean }[] }
	| { t: "list"; items: Val[] }
	| { t: "tuple"; left?: Val; right?: Val }
	| { t: "unknown" };

export type PbxWriteMode = "SNAPSHOT" | "APPEND" | "UPDATE";

export type PbxOutput = {
	datasetRid: string;
	writeMode: PbxWriteMode;
	primaryKey: string[];
};

export type PbxTranslated = PbxOutput & { plan: Plan; inputs: string[] };

export type PbxOptions = {
	outputs?: string[];
	columnsOf?: (plan: Plan) => Promise<string[]>;
	rowsOf?: (plan: Plan) => Promise<unknown[][]>;
	parameters?: Record<string, unknown>;
};

type Source = { kind: "transform"; id: string } | { kind: "dataset"; rid: string };

const rec = (value: unknown): Raw | undefined =>
	value && typeof value === "object" && !Array.isArray(value)
		? (value as Raw)
		: undefined;

const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const text = (value: unknown) => (typeof value === "string" ? value : "");

const numericLiterals = new Set([
	"integer",
	"long",
	"double",
	"float",
	"short",
	"byte",
	"decimal",
]);

const literalOf = (body: unknown): Val => {
	const node = rec(body);
	const type = text(node?.type);
	if (!node || !type) return { t: "unknown" };
	if (type === "null") return { t: "literal", value: null };
	const inner = node[type];
	const raw = rec(inner)?.value ?? inner;
	if (raw === null || raw === undefined) return { t: "literal", value: null };
	if (numericLiterals.has(type) && typeof raw === "string") {
		const parsed = Number(raw);
		return Number.isNaN(parsed)
			? { t: "literal", value: raw }
			: { t: "literal", value: parsed };
	}
	if (
		typeof raw === "string" ||
		typeof raw === "number" ||
		typeof raw === "boolean"
	)
		return { t: "literal", value: raw };
	return { t: "unknown" };
};

const parseValue = (value: unknown): Val => {
	const node = rec(value);
	const type = text(node?.type);
	if (!node || !type) return { t: "unknown" };
	const body = node[type];
	if (type === "primitive" || type === "composite" || type === "expression")
		return parseValue(body);
	if (type === "list")
		return { t: "list", items: arr(rec(body)?.elements).map(parseValue) };
	if (type === "dataset") return { t: "dataset", rid: text(rec(body)?.rid) };
	if (type === "transformOutput" || type === "transform")
		return { t: "transform", id: text(rec(body)?.id) };
	if (type === "column")
		return { t: "column", name: text(rec(body)?.columnName) };
	if (type === "columnExpression") {
		const call = rec(body);
		return call ? { t: "call", call } : { t: "unknown" };
	}
	if (type === "literal") return literalOf(body);
	if (type === "enum") return { t: "enum", value: text(rec(body)?.value) };
	if (type === "sort")
		return {
			t: "sort",
			columns: arr(rec(body)?.columns).map((column) => ({
				name: text(rec(column)?.columnName),
				desc: text(rec(column)?.direction).toUpperCase() === "DESCENDING",
			})),
		};
	if (type === "tuple") {
		const tuple = rec(body);
		return {
			t: "tuple",
			left: tuple?.left === undefined ? undefined : parseValue(tuple.left),
			right: tuple?.right === undefined ? undefined : parseValue(tuple.right),
		};
	}
	return { t: "unknown" };
};

const flatten = (val: Val): Val[] =>
	val.t === "list" ? val.items.flatMap(flatten) : [val];

const operandsOf = (call: Raw) =>
	Object.values(rec(call.arguments) ?? {}).flatMap((arg) =>
		flatten(parseValue(arg)),
	);

const namedOperand = (call: Raw, ...names: string[]) => {
	const args = rec(call.arguments) ?? {};
	for (const name of names)
		if (args[name] !== undefined) return parseValue(args[name]);
	return undefined;
};

const comparisons: Record<string, "eq" | "ne" | "lt" | "lte" | "gt" | "gte"> = {
	equals: "eq",
	eq: "eq",
	notEquals: "ne",
	notEqual: "ne",
	neq: "ne",
	ne: "ne",
	lessThan: "lt",
	lt: "lt",
	lessThanOrEquals: "lte",
	lte: "lte",
	greaterThan: "gt",
	gt: "gt",
	greaterThanOrEquals: "gte",
	gte: "gte",
};

const arithmetic: Record<string, "add" | "sub" | "mul" | "div" | "mod"> = {
	add: "add",
	plus: "add",
	subtract: "sub",
	minus: "sub",
	multiply: "mul",
	divide: "div",
	mod: "mod",
	modulo: "mod",
};

const unaryFunctions: Record<string, string> = {
	upper: "UPPER",
	trim: "TRIM",
	length: "LENGTH",
	abs: "ABS",
	floor: "FLOOR",
	ceil: "CEIL",
	sqrt: "SQRT",
};

const castTypes: Record<string, string> = {
	string: "STRING",
	integer: "INTEGER",
	long: "LONG",
	short: "SHORT",
	byte: "BYTE",
	double: "DOUBLE",
	float: "FLOAT",
	decimal: "DECIMAL",
	boolean: "BOOLEAN",
	date: "DATE",
	timestamp: "TIMESTAMP",
};

const exprOf = (val: Val): Expr => {
	if (val.t === "column") return col(val.name);
	if (val.t === "literal") return lit(val.value);
	if (val.t === "call") return callExpr(val.call);
	throw new Error(`unsupported expression value ${val.t}`);
};

const stringOf = (val: Val | undefined) => {
	if (val?.t === "literal") return String(val.value ?? "");
	if (val?.t === "enum") return val.value;
	return "";
};

const callExpr = (call: Raw): Expr => {
	const id = text(call.expressionId);
	const operands = operandsOf(call);
	const first = () => {
		if (!operands[0]) throw new Error(`expression ${id} needs an argument`);
		return exprOf(operands[0]);
	};
	const second = () => {
		if (!operands[1]) throw new Error(`expression ${id} needs two arguments`);
		return exprOf(operands[1]);
	};
	const comparison = comparisons[id];
	if (comparison) return { op: comparison, left: first(), right: second() };
	const arith = arithmetic[id];
	if (arith) {
		if (operands.length < 2)
			throw new Error(`expression ${id} needs two arguments`);
		return operands
			.slice(1)
			.reduce<Expr>(
				(left, right) => ({
					op: "arith",
					fn: arith,
					left,
					right: exprOf(right),
				}),
				first(),
			);
	}
	const unary = unaryFunctions[id];
	if (unary) return { op: "func", fn: unary, args: [first()] };
	if (id === "and" || id === "ossAnd") return and(...operands.map(exprOf));
	if (id === "or" || id === "ossOr") return or(...operands.map(exprOf));
	if (id === "not") return not(first());
	if (id === "isNull") return { op: "isNull", arg: first() };
	if (id === "isNotNull") return not({ op: "isNull", arg: first() });
	if (id === "lower") return { op: "lower", arg: first() };
	if (id === "alias") return first();
	if (id === "concat" || id === "concatenate")
		return { op: "func", fn: "CONCAT", args: operands.map(exprOf) };
	if (id === "coalesce")
		return operands
			.map(exprOf)
			.reduceRight((rest, arg) => ({
				op: "when",
				cond: { op: "isNull", arg },
				yes: rest,
				no: arg,
			}));
	if (id === "contains" || id === "startsWith")
		return { op: id, arg: first(), value: stringOf(operands[1]) };
	if (id === "cast") {
		const target =
			stringOf(namedOperand(call, "type", "targetType", "logicalType")) ||
			stringOf(operands[1]);
		const targetType = castTypes[target.toLowerCase()];
		if (!targetType) throw new Error(`unsupported cast type ${target}`);
		return { op: "cast", arg: first(), targetType };
	}
	throw new Error(`unsupported expression ${id}`);
};

const metrics: Record<string, MetricFn> = {
	sum: "sum",
	avg: "avg",
	average: "avg",
	mean: "avg",
	min: "min",
	max: "max",
	count: "countOf",
	countDistinct: "countDistinct",
	median: "median",
	stddev: "stddev",
	variance: "variance",
};

const aliasOf = (val: Val): { name?: string; inner: Val } => {
	if (val.t !== "call" || text(val.call.expressionId) !== "alias")
		return { inner: val };
	const name = stringOf(namedOperand(val.call, "alias", "name"));
	const inner = namedOperand(val.call, "expression") ?? { t: "unknown" };
	return { name: name || undefined, inner };
};

const instantiated = (snapshot: Raw) =>
	arr(snapshot.transforms).flatMap((item) => {
		const node = rec(item);
		return node && typeof node.transformId === "string"
			? [node as Raw & { transformId: string }]
			: [];
	});

export const isClientGraph = (snapshot: Raw) =>
	instantiated(snapshot).length > 0 ||
	arr(snapshot.targets).some((target) => rec(rec(target)?.source) !== undefined);

const sourceOf = (val: Val | undefined): Source | undefined => {
	if (val?.t === "transform") return { kind: "transform", id: val.id };
	if (val?.t === "dataset") return { kind: "dataset", rid: val.rid };
	return undefined;
};

const sourcesOf = (transform: Raw): Source[] =>
	Object.values(rec(transform.arguments) ?? {}).flatMap((arg) =>
		flatten(parseValue(arg)).flatMap((val) => sourceOf(val) ?? []),
	);

const targetSource = (target: Raw): Source | undefined => {
	const source = rec(target.source);
	const type = text(source?.type);
	if (!source || !type) return undefined;
	const body = rec(source[type]);
	if (type === "transform")
		return {
			kind: "transform",
			id: text(body?.instantiatedTransformId ?? body?.id),
		};
	if (type === "dataset") return { kind: "dataset", rid: text(body?.rid) };
	return undefined;
};

const targetRid = (target: Raw) => {
	const inner = rec(target.target);
	const dataset = rec(inner?.dataset);
	return (
		text(target.datasetRid) ||
		text(inner?.datasetRid) ||
		text(dataset?.datasetRid) ||
		text(dataset?.rid)
	);
};

const writeModeOf = (target: Raw): PbxWriteMode => {
	const inner = rec(target.target);
	const raw = target.writeMode ?? inner?.writeMode;
	const name = text(rec(raw)?.type ?? raw).toUpperCase() || "SNAPSHOT";
	if (name === "APPEND" || name === "UPDATE" || name === "SNAPSHOT")
		return name;
	throw new Error(`unsupported write mode ${name} for ${targetRid(target)}`);
};

export const clientOutputsOf = (snapshot: Raw): PbxOutput[] =>
	arr(snapshot.targets).flatMap((item) => {
		const target = rec(item);
		const datasetRid = target ? targetRid(target) : "";
		if (!target || !datasetRid || !targetSource(target)) return [];
		return [
			{
				datasetRid,
				writeMode: writeModeOf(target),
				primaryKey: arr(target.primaryKey).map(String),
			},
		];
	});

const targetFor = (snapshot: Raw, datasetRid: string) =>
	arr(snapshot.targets).flatMap((item) => {
		const target = rec(item);
		return target && targetRid(target) === datasetRid ? [target] : [];
	})[0];

const inputsOfSource = (
	source: Source | undefined,
	nodes: Map<string, Raw>,
	seen: Set<string>,
	found: Set<string>,
) => {
	if (!source) return;
	if (source.kind === "dataset") {
		found.add(source.rid);
		return;
	}
	const node = nodes.get(source.id);
	if (!node || seen.has(source.id)) return;
	seen.add(source.id);
	for (const next of sourcesOf(node)) inputsOfSource(next, nodes, seen, found);
};

export const clientInputsOf = (snapshot: Raw, datasetRid: string) => {
	const target = targetFor(snapshot, datasetRid);
	if (!target) return [];
	const nodes = new Map(instantiated(snapshot).map((t) => [text(t.id), t]));
	const found = new Set<string>();
	inputsOfSource(targetSource(target), nodes, new Set(), found);
	found.delete(datasetRid);
	return [...found];
};

type Context = {
	nodes: Map<string, Raw>;
	plans: Map<string, Plan>;
	visiting: Set<string>;
	columnsOf: (plan: Plan) => Promise<string[]>;
	rowsOf: (plan: Plan) => Promise<unknown[][]>;
};

const arg = (transform: Raw, name: string) => {
	const value = rec(transform.arguments)?.[name];
	return value === undefined ? undefined : parseValue(value);
};

const needArg = (transform: Raw, name: string) => {
	const val = arg(transform, name);
	if (!val || val.t === "unknown")
		throw new Error(`transform ${text(transform.id)} needs ${name}`);
	return val;
};

const planOfSource = async (
	source: Source | undefined,
	context: Context,
	owner: string,
): Promise<Plan> => {
	if (!source) throw new Error(`transform ${owner} has no input`);
	if (source.kind === "dataset") return scan(source.rid);
	return planOfTransform(source.id, context);
};

const inputOf = (transform: Raw, name: string, context: Context) =>
	planOfSource(
		sourceOf(needArg(transform, name)),
		context,
		text(transform.id),
	);

const columnNames = (val: Val | undefined) =>
	val ? flatten(val).flatMap((item) => (item.t === "column" ? [item.name] : [])) : [];

const projectPlan = async (
	input: Plan,
	added: { name: string; expr: Expr }[],
	keepRemaining: boolean,
	context: Context,
): Promise<Plan> => {
	if (!keepRemaining) return { kind: "project", input, columns: added };
	const existing = await context.columnsOf(input);
	const overrides = new Map(added.map((c) => [c.name, c]));
	const names = new Set(existing);
	return {
		kind: "project",
		input,
		columns: [
			...existing.map((name) => overrides.get(name) ?? { name, expr: col(name) }),
			...added.filter((c) => !names.has(c.name)),
		],
	};
};

const namedColumns = (val: Val | undefined) =>
	flatten(val ?? { t: "unknown" }).map((item) => {
		const { name, inner } = aliasOf(item);
		const expr = exprOf(inner);
		const resolved = name ?? (expr.op === "col" ? expr.name : undefined);
		if (!resolved) throw new Error("expression column needs an alias");
		return { name: resolved, expr };
	});

const joinTypes: Record<string, "inner" | "left" | "right" | "full" | "semi" | "anti"> =
	{
		inner: "inner",
		left: "left",
		right: "right",
		full: "full",
		full_outer: "full",
		semi: "semi",
		anti: "anti",
	};

const joinPlan = async (transform: Raw, context: Context): Promise<Plan> => {
	const id = text(transform.id);
	const left = await inputOf(transform, "left", context);
	const right = await inputOf(transform, "right", context);
	const type = joinTypes[stringOf(arg(transform, "type")).toLowerCase()] ?? "left";
	const on = flatten(arg(transform, "joinKey") ?? { t: "unknown" }).flatMap(
		(pair): [string, string][] =>
			pair.t === "tuple" && pair.left?.t === "column" && pair.right?.t === "column"
				? [[pair.left.name, pair.right.name]]
				: [],
	);
	if (!on.length && type !== "inner")
		throw new Error(`transform ${id} needs at least one join key`);
	const leftNames = await context.columnsOf(left);
	const rightNames = await context.columnsOf(right);
	const keptLeft = columnNames(arg(transform, "leftColumnsToKeep"));
	const keptRight = columnNames(arg(transform, "rightColumnsToKeep"));
	const prefix = stringOf(arg(transform, "rightSidePrefix"));
	for (const name of [...keptLeft, ...on.map(([a]) => a)])
		if (!leftNames.includes(name))
			throw new Error(`transform ${id} uses unknown columns: ${name}`);
	for (const name of [...keptRight, ...on.map(([, b]) => b)])
		if (!rightNames.includes(name))
			throw new Error(`transform ${id} uses unknown columns: ${name}`);
	const leftOut = keptLeft.length ? keptLeft : leftNames;
	const rightOut = type === "semi" || type === "anti" ? [] : keptRight.length ? keptRight : rightNames;
	const taken = new Set(leftOut);
	const selectColumns = [
		...leftOut.map((name) => ({ side: "left" as const, col: name, alias: name })),
		...rightOut.map((name) => {
			let alias = `${prefix}${name}`;
			if (taken.has(alias)) alias = `${alias}_right`;
			let index = 2;
			while (taken.has(alias)) {
				alias = `${prefix}${name}_right_${index}`;
				index += 1;
			}
			taken.add(alias);
			return { side: "right" as const, col: name, alias };
		}),
	];
	return { kind: "join", left, right, on, type, selectColumns };
};

const unionPlan = async (transform: Raw, context: Context): Promise<Plan> => {
	const sources = flatten(needArg(transform, "datasetsToUnion")).flatMap(
		(val) => sourceOf(val) ?? [],
	);
	if (sources.length < 2)
		throw new Error(`transform ${text(transform.id)} needs two inputs to union`);
	const plans = await Promise.all(
		sources.map((source) =>
			planOfSource(source, context, text(transform.id)),
		),
	);
	return plans
		.slice(1)
		.reduce<Plan>(
			(left, right) => ({
				kind: "setOp",
				left,
				right,
				operation: "UNION",
				byName: true,
			}),
			plans[0],
		);
};

const aggregatePlan = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const input = await inputOf(transform, "dataset", context);
	const groupBy = columnNames(arg(transform, "groupByColumns")).map((name) => ({
		name,
		expr: col(name),
	}));
	const aggregations = flatten(needArg(transform, "aggregations")).map(
		(item) => {
			const { name, inner } = aliasOf(item);
			if (inner.t !== "call")
				throw new Error(
					`transform ${text(transform.id)} has an invalid aggregation`,
				);
			const id = text(inner.call.expressionId);
			const operand = operandsOf(inner.call)[0];
			const fn = metrics[id];
			if (!fn) throw new Error(`unsupported aggregation ${id}`);
			const expr = operand ? exprOf(operand) : undefined;
			const metric = fn === "countOf" && !expr ? "count" : fn;
			const label =
				name ?? `${id}${expr?.op === "col" ? `_${expr.name}` : ""}`;
			return { name: label, fn: metric, expr };
		},
	);
	return { kind: "aggregate", input, groupBy, metrics: aggregations };
};

const overFns: Record<string, OverFn> = {
	rowNumber: "rowNumber",
	row_number: "rowNumber",
	rank: "rank",
	denseRank: "denseRank",
	dense_rank: "denseRank",
	percentRank: "percentRank",
	ntile: "ntile",
	lag: "lag",
	lead: "lead",
	first: "first",
	firstValue: "first",
	last: "last",
	lastValue: "last",
	sum: "sum",
	avg: "avg",
	average: "avg",
	mean: "avg",
	min: "min",
	max: "max",
	count: "count",
};

const orderedOverFns = new Set<OverFn>([
	"rowNumber",
	"rank",
	"denseRank",
	"percentRank",
	"ntile",
	"lag",
	"lead",
]);

const windowArgNames = new Set([
	"partitionBy",
	"partitionByColumns",
	"orderBy",
	"sorting",
]);

const sortKeys = (val: Val | undefined) =>
	val?.t === "sort"
		? val.columns.map((c) => ({ expr: col(c.name), desc: c.desc }))
		: columnNames(val).map((name) => ({ expr: col(name), desc: false }));

const windowCall = (
	val: Val,
	partitionBy: Expr[],
	orderBy: { expr: Expr; desc?: boolean }[],
	owner: string,
): Expr => {
	if (val.t !== "call")
		throw new Error(`transform ${owner} needs a window expression`);
	const id = text(val.call.expressionId);
	const fn = overFns[id];
	if (!fn) throw new Error(`unsupported window expression ${id}`);
	const args = Object.entries(rec(val.call.arguments) ?? {})
		.filter(([name]) => !windowArgNames.has(name))
		.flatMap(([, value]) => flatten(parseValue(value)))
		.map(exprOf);
	const ownPartition = namedOperand(
		val.call,
		"partitionBy",
		"partitionByColumns",
	);
	const ownOrder = namedOperand(val.call, "orderBy", "sorting");
	const order = ownOrder ? sortKeys(ownOrder) : orderBy;
	const ordered = orderedOverFns.has(fn);
	if (ordered && !order.length)
		throw new Error(`window expression ${id} needs an order`);
	return {
		op: "over",
		fn,
		args,
		partitionBy: ownPartition
			? columnNames(ownPartition).map(col)
			: partitionBy,
		orderBy: order,
		frame: ordered ? undefined : order.length ? "running" : "partition",
	};
};

const windowedProjectPlan = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const id = text(transform.id);
	const input = await inputOf(transform, "dataset", context);
	const partitionBy = columnNames(
		arg(transform, "partitionBy") ?? arg(transform, "partitionByColumns"),
	).map(col);
	const orderBy = sortKeys(
		arg(transform, "orderBy") ?? arg(transform, "sorting"),
	);
	const raw =
		arg(transform, "expressions") ??
		arg(transform, "columns") ??
		needArg(transform, "expression");
	const added = flatten(raw).map((item) => {
		const { name, inner } = aliasOf(item);
		if (!name) throw new Error(`transform ${id} window column needs an alias`);
		return { name, expr: windowCall(inner, partitionBy, orderBy, id) };
	});
	return projectPlan(input, added, true, context);
};

const dropPlan = async (transform: Raw, context: Context): Promise<Plan> => {
	const input = await inputOf(transform, "dataset", context);
	const dropped = new Set(
		columnNames(arg(transform, "columns") ?? arg(transform, "columnsToDrop")),
	);
	const names = await context.columnsOf(input);
	return {
		kind: "project",
		input,
		columns: names
			.filter((name) => !dropped.has(name))
			.map((name) => ({ name, expr: col(name) })),
	};
};

const dropDuplicatesPlan = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const id = text(transform.id);
	const input = await inputOf(transform, "dataset", context);
	const names = await context.columnsOf(input);
	const keys = columnNames(
		arg(transform, "columns") ?? arg(transform, "subset"),
	);
	const unknown = keys.filter((name) => !names.includes(name));
	if (unknown.length)
		throw new Error(
			`transform ${id} uses unknown columns: ${unknown.join(", ")}`,
		);
	const marker = "__fossantir_row";
	const numbered: Plan = {
		kind: "project",
		input,
		columns: [
			...names.map((name) => ({ name, expr: col(name) })),
			{
				name: marker,
				expr: {
					op: "over",
					fn: "rowNumber",
					args: [],
					partitionBy: (keys.length ? keys : names).map(col),
					orderBy: names.map((name) => ({ expr: col(name) })),
				},
			},
		],
	};
	return {
		kind: "project",
		input: filter(numbered, { op: "eq", left: col(marker), right: lit(1) }),
		columns: names.map((name) => ({ name, expr: col(name) })),
	};
};

const pivotPlan = async (transform: Raw, context: Context): Promise<Plan> => {
	const id = text(transform.id);
	const input = await inputOf(transform, "dataset", context);
	const groupBy = columnNames(arg(transform, "groupByColumns")).map((name) => ({
		name,
		expr: col(name),
	}));
	const pivotColumn = columnNames(
		arg(transform, "pivotColumn") ?? arg(transform, "pivotColumns"),
	)[0];
	if (!pivotColumn) throw new Error(`transform ${id} needs a pivot column`);
	const given = flatten(
		arg(transform, "values") ?? { t: "list", items: [] },
	).flatMap((val) => (val.t === "literal" ? [val.value] : []));
	const values = given.length
		? given
		: (
				await context.rowsOf({
					kind: "sort",
					input: {
						kind: "aggregate",
						input,
						groupBy: [{ name: pivotColumn, expr: col(pivotColumn) }],
						metrics: [],
					},
					keys: [{ expr: col(pivotColumn) }],
				})
			).map((row) => row[0] as string | number | boolean | null);
	const aggregations = flatten(needArg(transform, "aggregations")).map(
		(item) => {
			const { name, inner } = aliasOf(item);
			if (inner.t !== "call")
				throw new Error(`transform ${id} has an invalid aggregation`);
			const fnId = text(inner.call.expressionId);
			const fn = metrics[fnId];
			if (!fn) throw new Error(`unsupported aggregation ${fnId}`);
			const operand = operandsOf(inner.call)[0];
			return {
				name: name ?? fnId,
				fn,
				expr: operand ? exprOf(operand) : undefined,
			};
		},
	);
	const many = aggregations.length > 1;
	return {
		kind: "aggregate",
		input,
		groupBy,
		metrics: values.flatMap((value) =>
			aggregations.map((agg) => {
				const match: Expr =
					value === null
						? { op: "isNull", arg: col(pivotColumn) }
						: { op: "eq", left: col(pivotColumn), right: lit(value) };
				const label = String(value ?? "null");
				return {
					name: many ? `${label}_${agg.name}` : label,
					fn: agg.fn,
					expr: { op: "when", cond: match, yes: agg.expr ?? lit(1) },
				};
			}),
		),
	};
};

const unpivotPlan = async (transform: Raw, context: Context): Promise<Plan> => {
	const input = await inputOf(transform, "dataset", context);
	const names = await context.columnsOf(input);
	const unpivotColumns = columnNames(
		arg(transform, "columns") ?? arg(transform, "unpivotColumns"),
	);
	return {
		kind: "unpivot",
		input,
		keepColumns: names.filter((name) => !unpivotColumns.includes(name)),
		unpivotColumns,
		nameCol: stringOf(arg(transform, "nameColumn")) || "name",
		valueCol: stringOf(arg(transform, "valueColumn")) || "value",
	};
};

const withCurrentColumn = (value: unknown, name: string): unknown => {
	if (Array.isArray(value))
		return value.map((item) => withCurrentColumn(item, name));
	const node = rec(value);
	if (!node) return value;
	const call = rec(node.columnExpression);
	if (
		node.type === "columnExpression" &&
		text(call?.expressionId) === "currentColumn"
	)
		return { type: "column", column: { columnName: name } };
	return Object.fromEntries(
		Object.entries(node).map(([key, item]) => [
			key,
			withCurrentColumn(item, name),
		]),
	);
};

const columnMatcher = (val: Val, id: string): ((name: string) => boolean) => {
	if (val.t === "literal") return () => val.value === true;
	if (val.t === "column") return (name) => name === val.name;
	if (val.t === "list") {
		const names = new Set(flatten(val).map((item) => item.t === "column" ? item.name : stringOf(item)));
		return (name) => names.has(name);
	}
	if (val.t !== "call")
		throw new Error(`transform ${id} has an invalid condition`);
	const fn = text(val.call.expressionId);
	const operands = operandsOf(val.call);
	const strings = operands.map((item) => stringOf(item));
	if (fn === "and" || fn === "or") {
		const parts = operands.map((item) => columnMatcher(item, id));
		return fn === "and"
			? (name) => parts.every((part) => part(name))
			: (name) => parts.some((part) => part(name));
	}
	if (fn === "not") {
		const inner = columnMatcher(operands[0] ?? { t: "unknown" }, id);
		return (name) => !inner(name);
	}
	if (fn === "columnNameEquals" || fn === "columnNameIn")
		return (name) => strings.includes(name);
	if (fn === "columnNameMatches" || fn === "columnNameRegex") {
		const pattern = safeRegex(strings[0] ?? "");
		if (!pattern) throw new Error("unsafe or invalid regex pattern");
		return (name) => pattern.test(name);
	}
	if (fn === "columnNameContains")
		return (name) => name.includes(strings[0] ?? "");
	if (fn === "columnNameStartsWith")
		return (name) => name.startsWith(strings[0] ?? "");
	if (fn === "columnNameEndsWith")
		return (name) => name.endsWith(strings[0] ?? "");
	throw new Error(`unsupported column condition ${fn}`);
};

export const matchMetadataColumns = (expression: unknown, names: string[]) => {
	const matches = columnMatcher(parseValue(expression), "metadata expression");
	return names.filter(matches);
};

const matchedColumns = async (
	transform: Raw,
	input: Plan,
	context: Context,
	skip: string[] = [],
) => {
	const matches = columnMatcher(
		needArg(transform, "condition"),
		text(transform.id),
	);
	return (await context.columnsOf(input)).filter(
		(name) => !skip.includes(name) && matches(name),
	);
};

const outputNameOf = (transform: Raw) => {
	const spec = rec(rec(transform.arguments)?.outputColumnName);
	const type = text(spec?.type) || "concat";
	const body = rec(spec?.[type]) ?? spec ?? {};
	if (type === "regexReplace") {
		const pattern = safeRegex(text(body.pattern), "g");
		if (!pattern) throw new Error("unsafe or invalid regex pattern");
		const replace = text(body.replace);
		return (name: string) => name.replace(pattern, replace);
	}
	if (type !== "concat")
		throw new Error(`unsupported output column name ${type}`);
	return (name: string) => `${text(body.prefix)}${name}${text(body.suffix)}`;
};

const flagArg = (transform: Raw, name: string, fallback: boolean) => {
	const val = arg(transform, name);
	return val?.t === "literal" ? val.value === true : fallback;
};

const projectOnConditionPlan = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const input = await inputOf(transform, "dataset", context);
	const matched = await matchedColumns(transform, input, context);
	const template = rec(transform.arguments)?.expressionToApply;
	if (template === undefined)
		throw new Error(`transform ${text(transform.id)} needs expressionToApply`);
	const rename = outputNameOf(transform);
	const keepRemaining = flagArg(transform, "keepRemainingColumns", true);
	const keepMatched = flagArg(transform, "keepMatchedColumns", false);
	const added = matched.map((name) => ({
		name: rename(name),
		expr: exprOf(aliasOf(parseValue(withCurrentColumn(template, name))).inner),
	}));
	const replaced = new Set(added.map((c) => c.name));
	const kept = (await context.columnsOf(input)).filter(
		(name) =>
			!replaced.has(name) &&
			(matched.includes(name) ? keepMatched : keepRemaining),
	);
	return {
		kind: "project",
		input,
		columns: [...kept.map((name) => ({ name, expr: col(name) })), ...added],
	};
};

const aggregateOnConditionPlan = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const id = text(transform.id);
	const input = await inputOf(transform, "dataset", context);
	const groupNames = columnNames(arg(transform, "groupByColumns"));
	const matched = await matchedColumns(transform, input, context, groupNames);
	const raw = rec(transform.arguments)?.expressionsToApply;
	if (raw === undefined)
		throw new Error(`transform ${id} needs expressionsToApply`);
	return {
		kind: "aggregate",
		input,
		groupBy: groupNames.map((name) => ({ name, expr: col(name) })),
		metrics: matched.flatMap((column) =>
			flatten(parseValue(withCurrentColumn(raw, column))).map((item) => {
				const { name, inner } = aliasOf(item);
				if (inner.t !== "call")
					throw new Error(`transform ${id} has an invalid aggregation`);
				const fnId = text(inner.call.expressionId);
				const fn = metrics[fnId];
				if (!fn) throw new Error(`unsupported aggregation ${fnId}`);
				const operand = operandsOf(inner.call)[0];
				return {
					name: name ? name.replaceAll("{column}", column) : `${fnId}_${column}`,
					fn,
					expr: operand ? exprOf(operand) : col(column),
				};
			}),
		),
	};
};

const numberArg = (transform: Raw, name: string, fallback: number) => {
	const val = arg(transform, name);
	return val?.t === "literal" && typeof val.value === "number"
		? val.value
		: fallback;
};

const notNull = (name: string): Expr => not({ op: "isNull", arg: col(name) });

const histogramPlan = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const id = text(transform.id);
	const input = await inputOf(transform, "dataset", context);
	const column = columnNames(arg(transform, "column"))[0];
	if (!column) throw new Error(`transform ${id} needs a column`);
	const bins = Math.max(1, Math.floor(numberArg(transform, "binCount", 10)));
	const [bounds] = await context.rowsOf({
		kind: "aggregate",
		input,
		groupBy: [],
		metrics: [
			{ name: "lo", fn: "min", expr: col(column) },
			{ name: "hi", fn: "max", expr: col(column) },
		],
	});
	const lo = Number(bounds?.[0] ?? Number.NaN);
	const hi = Number(bounds?.[1] ?? Number.NaN);
	const start = Number.isFinite(lo) ? lo : 0;
	const given = numberArg(transform, "binWidth", 0);
	const width = given > 0 ? given : Number.isFinite(hi) && hi > start ? (hi - start) / bins : 1;
	const last = start + width * (bins - 1);
	const value: Expr = { op: "cast", arg: col(column), targetType: "DOUBLE" };
	const binned: Plan = {
		kind: "project",
		input: filter(input, notNull(column)),
		columns: [
			{
				name: "bin_start",
				expr:
					given > 0
						? { op: "bucket", arg: value, width, origin: start }
						: {
								op: "when",
								cond: { op: "gte", left: value, right: lit(last) },
								yes: lit(last),
								no: { op: "bucket", arg: value, width, origin: start },
							},
			},
		],
	};
	return {
		kind: "sort",
		input: {
			kind: "project",
			input: {
				kind: "aggregate",
				input: binned,
				groupBy: [{ name: "bin_start", expr: col("bin_start") }],
				metrics: [{ name: "count", fn: "count" }],
			},
			columns: [
				{ name: "bin_start", expr: col("bin_start") },
				{
					name: "bin_end",
					expr: { op: "arith", fn: "add", left: col("bin_start"), right: lit(width) },
				},
				{ name: "count", expr: col("count") },
			],
		},
		keys: [{ expr: col("bin_start") }],
	};
};

const kmeansPlan = async (transform: Raw, context: Context): Promise<Plan> => {
	const id = text(transform.id);
	const input = await inputOf(transform, "dataset", context);
	const features = columnNames(arg(transform, "columns"));
	if (!features.length) throw new Error(`transform ${id} needs columns`);
	const k = Math.max(1, Math.floor(numberArg(transform, "k", 2)));
	const iterations = Math.max(
		1,
		Math.floor(numberArg(transform, "maxIterations", 20)),
	);
	const output = stringOf(arg(transform, "outputColumn")) || "cluster";
	const points = (
		await context.rowsOf({
			kind: "project",
			input: filter(input, and(...features.map(notNull))),
			columns: features.map((name) => ({ name, expr: col(name) })),
		})
	).map((row) => row.map(Number));
	const distinct = [
		...new Map(points.map((p) => [p.join(","), p])).values(),
	].sort((a, b) => {
		const at = a.findIndex((v, i) => v !== b[i]);
		return at < 0 ? 0 : a[at] - b[at];
	});
	const count = Math.min(k, distinct.length);
	let centroids = Array.from(
		{ length: count },
		(_, i) => distinct[Math.floor((i * distinct.length) / count)],
	);
	const nearest = (p: number[]) =>
		centroids.reduce(
			(best, c, i) => {
				const d = c.reduce((sum, v, j) => sum + (v - p[j]) ** 2, 0);
				return d < best.d ? { i, d } : best;
			},
			{ i: 0, d: Number.POSITIVE_INFINITY },
		).i;
	for (let step = 0; step < iterations; step += 1) {
		const sums = centroids.map(() => ({ n: 0, v: features.map(() => 0) }));
		for (const p of points) {
			const bucket = sums[nearest(p)];
			bucket.n += 1;
			for (const [j, v] of p.entries()) bucket.v[j] += v;
		}
		const next = sums.map((s, i) =>
			s.n ? s.v.map((v) => v / s.n) : centroids[i],
		);
		const moved = next.some((c, i) => c.some((v, j) => v !== centroids[i][j]));
		centroids = next;
		if (!moved) break;
	}
	const distances = centroids.map((c) =>
		features
			.map((name, j): Expr => {
				const diff: Expr = {
					op: "arith",
					fn: "sub",
					left: { op: "cast", arg: col(name), targetType: "DOUBLE" },
					right: lit(c[j]),
				};
				return { op: "arith", fn: "mul", left: diff, right: diff };
			})
			.reduce((left, right) => ({ op: "arith", fn: "add", left, right })),
	);
	const cluster = distances.reduceRight<Expr>(
		(no, d, i) => ({
			op: "when",
			cond: and(
				...features.map(notNull),
				...distances.flatMap((other, j): Expr[] =>
					j === i
						? []
						: [{ op: j < i ? "lt" : "lte", left: d, right: other }],
				),
			),
			yes: lit(i),
			no,
		}),
		{ op: "lit", value: null },
	);
	return projectPlan(input, [{ name: output, expr: cluster }], true, context);
};

const unwrap = (value: unknown): Raw => {
	const node = rec(value) ?? {};
	return node.type === "primitive" || node.type === "expression"
		? unwrap(node[text(node.type)])
		: node;
};

const llmPlan = async (
	input: Plan,
	alias: string,
	call: Raw,
	context: Context,
): Promise<Plan> => {
	const args = rec(call.arguments) ?? {};
	const selected = unwrap(args.model);
	const modelSpec = rec(selected.model) ?? {};
	const identifier = rec(modelSpec.modelIdentifier) ?? {};
	const model = findModel(text(modelSpec.modelId)) ?? findModelByRid(text(identifier.languageModelRid));
	if (!model?.provider.id) throw new Error("useLlm needs a configured language model");
	const outputType = unwrap(args.outputType);
	const physical = rec(outputType.typeParam)?.type ?? rec(outputType.typeParamV2)?.type;
	if (physical && text(rec(physical)?.type) !== "string")
		throw new Error("useLlm currently supports string outputs only");
	if (stringOf(parseValue(args.outputMode)) === "with_errors")
		throw new Error("useLlm with_errors output mode is not supported");
	const promptExpr = (value: unknown): Expr => {
		const parsed = parseValue(value);
		if (parsed.t === "unknown") throw new Error("useLlm needs a prompt");
		if (parsed.t === "call" && parsed.call.expressionId === "formatString") {
			const format = stringOf(namedOperand(parsed.call, "formatString"));
			const values = flatten(namedOperand(parsed.call, "formatArguments") ?? { t: "list", items: [] });
			let index = 0;
			const parts: Expr[] = [];
			let cursor = 0;
			for (const match of format.matchAll(/%[%s]/g)) {
				const at = match.index ?? 0;
				if (at > cursor) parts.push(lit(format.slice(cursor, at)));
				parts.push(match[0] === "%%" ? lit("%") : exprOf(values[index++] ?? { t: "literal", value: "" }));
				cursor = at + 2;
			}
			if (cursor < format.length) parts.push(lit(format.slice(cursor)));
			return parts.length ? { op: "func", fn: "CONCAT", args: parts } : lit("");
		}
		return { op: "func", fn: "CONCAT", args: flatten(parsed).map(exprOf) };
	};
	const prompt = promptExpr(args.prompt);
	const system = args.systemPrompt ? promptExpr(args.systemPrompt) : lit("");
	const rows = await context.rowsOf({
		kind: "limit",
		input: {
			kind: "aggregate",
			input: { kind: "project", input, columns: [{ name: "prompt", expr: prompt }, { name: "system", expr: system }] },
			groupBy: [{ name: "prompt", expr: col("prompt") }, { name: "system", expr: col("system") }],
			metrics: [],
		},
		limit: 1001,
	});
	if (rows.length > 1000) throw new Error("useLlm exceeds the 1000 distinct prompts per build limit");
	let expression: Expr = lit(null);
	for (const [userPrompt, systemPrompt] of rows) {
		let answer = "";
		for await (const event of completionChunks(model, {
			genericChat: {
				messages: [
					...(systemPrompt ? [{ role: "SYSTEM", content: String(systemPrompt) }] : []),
					{ role: "USER", content: String(userPrompt ?? "") },
				],
			},
		})) {
			const delta = rec(event.contentBlockDelta);
			answer += text(rec(delta?.textDelta)?.text);
			const choices = arr(rec(event.chunkChoices)?.choices);
			answer += text(rec(rec(choices[0])?.message)?.content);
		}
		expression = {
			op: "when",
			cond: and({ op: "eq", left: prompt, right: lit(String(userPrompt ?? "")) }, { op: "eq", left: system, right: lit(String(systemPrompt ?? "")) }),
			yes: lit(answer),
			no: expression,
		};
	}
	return projectPlan(input, [{ name: alias, expr: expression }], true, context);
};

const planOfNode = async (
	transform: Raw,
	context: Context,
): Promise<Plan> => {
	const kind = text(transform.transformId);
	const id = text(transform.id);
	if (kind === "frontendJoin") return joinPlan(transform, context);
	if (/^(wide|narrow|first)?[uU]nionByName$/.test(kind))
		return unionPlan(transform, context);
	if (kind === "aggregate") return aggregatePlan(transform, context);
	if (kind === "windowedProject") return windowedProjectPlan(transform, context);
	if (kind === "drop") return dropPlan(transform, context);
	if (kind === "dropDuplicates") return dropDuplicatesPlan(transform, context);
	if (kind === "pivot") return pivotPlan(transform, context);
	if (kind === "unpivot") return unpivotPlan(transform, context);
	if (kind === "projectOnCondition")
		return projectOnConditionPlan(transform, context);
	if (kind === "aggregateOnCondition")
		return aggregateOnConditionPlan(transform, context);
	if (kind === "histogramChart") return histogramPlan(transform, context);
	if (kind === "kmeans") return kmeansPlan(transform, context);
	if (kind === "textBlock")
		throw new Error(`transform ${id} is a text block and has no output`);
	const input = await inputOf(transform, "dataset", context);
	if (kind === "noOpTable") return input;
	if (kind === "filter")
		return filter(input, exprOf(needArg(transform, "filterCondition")));
	if (kind === "sort") {
		const sorting = needArg(transform, "sorting");
		if (sorting.t !== "sort")
			throw new Error(`transform ${id} has an invalid sorting`);
		return {
			kind: "sort",
			input,
			keys: sorting.columns.map((c) => ({ expr: col(c.name), desc: c.desc })),
		};
	}
	if (kind === "project") {
		const keep = arg(transform, "keepRemainingColumns");
		return projectPlan(
			input,
			namedColumns(arg(transform, "columns")),
			keep?.t === "literal" && keep.value === true,
			context,
		);
	}
	if (kind === "computeExpressionIfAbsent" && arg(transform, "disableStore")?.t === "literal" && arg(transform, "disableStore")?.value === true) {
		const { name, inner } = aliasOf(needArg(transform, "expression"));
		if (inner.t !== "call" || inner.call.expressionId !== "useLlm")
			throw new Error("computeExpressionIfAbsent currently supports useLlm only");
		if (!name) throw new Error("useLlm output needs an alias");
		return llmPlan(input, name, inner.call, context);
	}
	if (kind === "applyExpression" || kind === "applyExpressionStateful") {
		const { name, inner } = aliasOf(needArg(transform, "expression"));
		if (inner.t === "call" && inner.call.expressionId === "useLlm") {
			if (!name) throw new Error("useLlm output needs an alias");
			return llmPlan(input, name, inner.call, context);
		}
		return projectPlan(
			input,
			namedColumns(needArg(transform, "expression")),
			true,
			context,
		);
	}
	throw new Error(`unsupported transform type ${kind}`);
};

const planOfTransform = async (id: string, context: Context): Promise<Plan> => {
	const memo = context.plans.get(id);
	if (memo) return memo;
	const node = context.nodes.get(id);
	if (!node) throw new Error(`unknown pipeline transform ${id}`);
	if (context.visiting.has(id)) throw new Error(`pipeline cycle through ${id}`);
	context.visiting.add(id);
	const plan = await planOfNode(node, context);
	context.visiting.delete(id);
	context.plans.set(id, plan);
	return plan;
};

const defaultColumnsOf = async (plan: Plan) =>
	(await execute(limit(plan, 0), { maxRows: 0 })).columns.map((c) => c.name);

const defaultRowsOf = async (plan: Plan) =>
	(await execute(plan, { maxRows: 0 })).rows as unknown[][];

const referenceId = (node: Raw) => {
	const type = text(node.type);
	if (type !== "reference" && type !== "parameter" && type !== "variable")
		return undefined;
	const body = rec(node[type]);
	return (
		text(body?.parameterId ?? body?.variableId ?? body?.id ?? body?.name) ||
		undefined
	);
};

const definedValues = (snapshot: Raw, overrides: Record<string, unknown>) => {
	const values = new Map<string, unknown>();
	for (const key of ["parameters", "variables"]) {
		const list = snapshot[key];
		if (Array.isArray(list))
			for (const item of list) {
				const node = rec(item);
				const value = node?.value ?? node?.defaultValue;
				if (node && text(node.id)) values.set(text(node.id), value);
				if (node && text(node.name)) values.set(text(node.name), value);
			}
		for (const [name, value] of Object.entries(
			Array.isArray(list) ? {} : (rec(list) ?? {}),
		))
			values.set(name, rec(value)?.value ?? rec(value)?.defaultValue ?? value);
	}
	for (const [name, value] of Object.entries(overrides))
		values.set(name, value);
	return values;
};

const resolveReferences = (
	value: unknown,
	values: Map<string, unknown>,
	depth = 0,
): unknown => {
	if (Array.isArray(value))
		return value.map((item) => resolveReferences(item, values, depth));
	const node = rec(value);
	if (!node) return value;
	const ref = referenceId(node);
	if (ref !== undefined) {
		if (!values.has(ref)) throw new Error(`unknown pipeline parameter ${ref}`);
		if (depth > 16)
			throw new Error(`pipeline parameter ${ref} refers to itself`);
		return resolveReferences(values.get(ref), values, depth + 1);
	}
	return Object.fromEntries(
		Object.entries(node).map(([key, item]) => [
			key,
			resolveReferences(item, values, depth),
		]),
	);
};

export const translateGraph = async (
	snapshot: Raw,
	options: PbxOptions = {},
): Promise<PbxTranslated[]> => {
	const values = definedValues(snapshot, options.parameters ?? {});
	const context: Context = {
		nodes: new Map(
			instantiated(snapshot).map((t) => [
				text(t.id),
				resolveReferences(t, values) as Raw,
			]),
		),
		plans: new Map(),
		visiting: new Set(),
		columnsOf: options.columnsOf ?? defaultColumnsOf,
		rowsOf: options.rowsOf ?? defaultRowsOf,
	};
	const wanted = options.outputs;
	const results: PbxTranslated[] = [];
	for (const output of clientOutputsOf(snapshot)) {
		if (wanted && !wanted.includes(output.datasetRid)) continue;
		const target = targetFor(snapshot, output.datasetRid) as Raw;
		const plan = await planOfSource(
			targetSource(target),
			context,
			output.datasetRid,
		);
		results.push({
			...output,
			plan,
			inputs: clientInputsOf(snapshot, output.datasetRid),
		});
	}
	return results;
};
