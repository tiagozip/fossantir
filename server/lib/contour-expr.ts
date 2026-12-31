import {
	and,
	col,
	type Expr,
	lit,
	type MetricFn,
	not,
	or,
	type TimePart,
	type TimeUnit,
	type WindowFn,
} from "../query/plan";
import { isNumeric } from "./contour-data";
import type { Field } from "./store";

export type Params = Record<string, unknown>;

export type Resolved = { expr: Expr; type: string };

const timeUnits: Record<string, TimeUnit> = {
	SECOND: "second",
	MINUTE: "minute",
	HOUR: "hour",
	DAY: "day",
	WEEK: "week",
	WEEK_STARTING_MONDAY: "weekMonday",
	MONTH: "month",
	YEAR: "year",
};

const timeParts: Record<string, TimePart> = {
	HOUR_OF_DAY: "hourOfDay",
	DAY_OF_WEEK: "dayOfWeek",
	DAY_OF_MONTH: "dayOfMonth",
	DAY_OF_YEAR: "dayOfYear",
	WEEK_OF_YEAR: "weekOfYear",
	MONTH_OF_YEAR: "monthOfYear",
};

export const columnName = (info: any): string =>
	typeof info === "string"
		? info
		: (info?.columnName ?? info?.identifier ?? info?.name ?? "");

const unwrap = (value: unknown): unknown =>
	value !== null && typeof value === "object" && !Array.isArray(value)
		? ((value as { value?: unknown }).value ?? null)
		: value;

export const termValues = (term: any, params: Params): unknown[] => {
	if (term?.type === "simple") {
		const id = term.parameterId?.id ?? term.parameterId;
		const value = unwrap(params[id]);
		if (value === undefined || value === null) return [];
		return (Array.isArray(value) ? value : [value]).map(unwrap);
	}
	if (term !== null && typeof term === "object" && "value" in term)
		return [term.value];
	return term === undefined || term === null ? [] : [term];
};

export const fieldType = (fields: Field[], name: string) =>
	fields.find((field) => field.name === name)?.type.toUpperCase() ?? "STRING";

export const coerce = (value: unknown, type: string) => {
	if (value === null || value === undefined) return null;
	if (isNumeric(type)) {
		const number = Number(value);
		return Number.isNaN(number) ? null : number;
	}
	if (type.toUpperCase() === "BOOLEAN")
		return value === true || value === "true" || value === 1 || value === "1";
	return typeof value === "string" ? value : String(value);
};

export const resolveColumn = (info: any, fields: Field[]): Resolved => {
	if (info?.timeBucket) {
		const inner = resolveColumn(info.column, fields);
		if (timeParts[info.timeBucket])
			return {
				expr: {
					op: "timePart",
					arg: inner.expr,
					part: timeParts[info.timeBucket],
					tz: info.timeZone,
				},
				type: "INTEGER",
			};
		const unit = timeUnits[info.timeBucket];
		if (!unit) return inner;
		return {
			expr: { op: "timeBucket", arg: inner.expr, unit, tz: info.timeZone },
			type: "LONG",
		};
	}
	if (info?.numBuckets !== undefined) {
		const inner = resolveColumn(info.column, fields);
		const min = Number(info.min);
		const max = Number(info.max);
		const width = (max - min) / Number(info.numBuckets);
		if (!Number.isFinite(width) || width <= 0) return inner;
		return {
			expr: { op: "bucket", arg: inner.expr, width, origin: min },
			type: "DOUBLE",
		};
	}
	if (info?.column && info["@class"]?.includes("aliased"))
		return resolveColumn(info.column, fields);
	const name = columnName(info);
	return { expr: col(name), type: fieldType(fields, name) };
};

export const needsRange = (info: any): boolean =>
	info?.numBuckets !== undefined &&
	(info.min === undefined ||
		info.min === null ||
		info.max === undefined ||
		info.max === null);

const comparisons = {
	EQUAL: "eq",
	NOT_EQUAL: "ne",
	GREATER_THAN: "gt",
	GREATER_THAN_EQUAL: "gte",
	GREATER_THAN_OR_EQUAL: "gte",
	LESS_THAN: "lt",
	LESS_THAN_EQUAL: "lte",
	LESS_THAN_OR_EQUAL: "lte",
} as const;

const literalType = (value: unknown) => {
	if (typeof value === "number") return Number.isInteger(value) ? "INTEGER" : "DOUBLE";
	if (typeof value === "boolean") return "BOOLEAN";
	return "STRING";
};

const binaryResultType = (op: string, left: string, right: string) => {
	if (["ADD", "SUBTRACT", "MULTIPLY", "DIVIDE", "MODULUS"].includes(op))
		return left === "DOUBLE" || right === "DOUBLE" || op === "DIVIDE"
			? "DOUBLE"
			: "INTEGER";
	if (["CONCATENATE", "LIKE", "RLIKE"].includes(op)) return "STRING";
	return "BOOLEAN";
};

const compare = (
	comparison: string,
	left: Expr,
	value: number | string,
): Expr => {
	const op = comparisons[comparison as keyof typeof comparisons];
	if (!op) throw new Error(`Unsupported comparison: ${comparison}`);
	return { op, left, right: lit(value) };
};

const escapeRegex = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

const wildcardPattern = (term: string, contains: boolean, escaped: boolean) => {
	let pattern = "";
	for (let i = 0; i < term.length; i++) {
		const char = term[i];
		if (escaped && char === "\\" && i + 1 < term.length) {
			pattern += escapeRegex(term[++i]);
			continue;
		}
		if (char === "*") pattern += ".*";
		else if (char === "?") pattern += ".";
		else pattern += escapeRegex(char);
	}
	return contains ? pattern : `^${pattern}$`;
};

const offsetMinutes = (ms: number, tz: string) => {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", {
			timeZone: tz,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
		})
			.formatToParts(new Date(ms))
			.map((part) => [part.type, Number(part.value)]),
	) as Record<string, number>;
	const local = Date.UTC(
		parts.year,
		parts.month - 1,
		parts.day,
		parts.hour,
		parts.minute,
		parts.second,
	);
	return (local - Math.floor(ms / 1000) * 1000) / 60000;
};

export const startOfDay = (ms: number, tz: string, plusDays = 0) => {
	const zone = tz === "Z" ? "UTC" : tz;
	const shifted = ms + offsetMinutes(ms, zone) * 60000;
	const day = new Date(shifted);
	const local = Date.UTC(
		day.getUTCFullYear(),
		day.getUTCMonth(),
		day.getUTCDate() + plusDays,
	);
	const guess = local - offsetMinutes(local, zone) * 60000;
	return local - offsetMinutes(guess, zone) * 60000;
};

const isDateOnly = (value: unknown) =>
	typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

const dateFilter = (filter: any, fields: Field[], params: Params): Expr => {
	const info = filter.column ?? filter.columns?.[0];
	const target = resolveColumn(info?.timeBucket ? info.column : info, fields);
	const tz = info?.timeZone ?? filter.timeZone ?? "UTC";
	const dateColumn = target.type === "DATE";
	const at = { op: "epochMs", arg: target.expr } as Expr;
	const bound = (term: any) => {
		const [value] = termValues(term, params);
		if (value === undefined || value === null) return undefined;
		const ms = Date.parse(String(value));
		if (Number.isNaN(ms)) return undefined;
		return { ms, dateOnly: isDateOnly(value) };
	};
	const left = bound(filter.left);
	const right = bound(filter.right) ?? left;
	if (!left) return { op: "true" };
	const startOf = (value: { ms: number; dateOnly: boolean }) =>
		dateColumn
			? value.ms
			: value.dateOnly
				? startOfDay(value.ms, tz)
				: value.ms;
	const afterEnd = (value: { ms: number; dateOnly: boolean }) =>
		dateColumn
			? value.ms + 86_400_000
			: value.dateOnly
				? startOfDay(value.ms, tz, 1)
				: value.ms + 1;
	const range = (from: number, to: number): Expr =>
		and(compare("GREATER_THAN_EQUAL", at, from), compare("LESS_THAN", at, to));
	const day = (value: { ms: number; dateOnly: boolean }): Expr => {
		const from = dateColumn ? value.ms : startOfDay(value.ms, tz);
		const to = dateColumn
			? value.ms + 86_400_000
			: startOfDay(value.ms, tz, 1);
		return range(from, to);
	};
	switch (filter.comparison) {
		case "ON":
			return info?.timeBucket || dateColumn || left.dateOnly
				? day(left)
				: compare("EQUAL", at, left.ms);
		case "AFTER":
			return compare("GREATER_THAN_EQUAL", at, startOf(left));
		case "AFTER_EXCLUSIVE":
			return compare("GREATER_THAN_EQUAL", at, afterEnd(left));
		case "BEFORE":
			return compare("LESS_THAN", at, afterEnd(left));
		case "BEFORE_EXCLUSIVE":
			return compare("LESS_THAN", at, startOf(left));
		case "BETWEEN":
			return range(startOf(left), afterEnd(right));
		default:
			throw new Error(`Unsupported date comparison: ${filter.comparison}`);
	}
};

export const filterExpr = (
	filter: any,
	fields: Field[],
	params: Params,
): Expr => {
	if (filter.type === "filter-group") {
		const parts = (filter.filterTypes ?? []).map((item: any) =>
			filterExpr(item, fields, params),
		);
		return filter.operation === "ANY" ? or(...parts) : and(...parts);
	}
	const columns = (filter.columns ?? (filter.column ? [filter.column] : [])).map(
		(info: any) => resolveColumn(info, fields),
	) as Resolved[];
	if (filter.type === "null-filter") {
		const parts = columns.map(({ expr }) => {
			const empty = filter.treatEmptyStringAsNull;
			if (filter.removeNull)
				return empty
					? ({ op: "notEmpty", arg: expr } as Expr)
					: not({ op: "isNull", arg: expr });
			return empty
				? not({ op: "notEmpty", arg: expr })
				: ({ op: "isNull", arg: expr } as Expr);
		});
		return and(...parts);
	}
	if (filter.type === "numeric-range-filter") {
		const lower = Number(termValues(filter.lowerValue, params)[0]);
		const upper = Number(termValues(filter.upperValue, params)[0]);
		return and(
			...columns.map(({ expr }) =>
				and(
					Number.isNaN(lower)
						? { op: "true" }
						: compare(filter.lowerComparison, expr, lower),
					Number.isNaN(upper)
						? { op: "true" }
						: compare(filter.upperComparison, expr, upper),
				),
			),
		);
	}
	if (filter.type === "numeric-filter-v2") {
		const values = (filter.values ?? [])
			.flatMap((term: any) => termValues(term, params))
			.map(Number)
			.filter((value: number) => !Number.isNaN(value));
		if (!values.length) return { op: "true" };
		return and(
			...columns.map(({ expr }) => {
				const parts = values.map((value: number) =>
					compare(filter.comparison, expr, value),
				);
				return filter.comparison === "NOT_EQUAL" ? and(...parts) : or(...parts);
			}),
		);
	}
	if (filter.type === "date-filter") return dateFilter(filter, fields, params);
	if (filter.type === "regex-filter") {
		const [pattern] = termValues(filter.regex, params);
		if (pattern === undefined || pattern === null || pattern === "")
			return { op: "true" };
		return or(
			...columns.map(
				({ expr }): Expr => ({
					op: "regex",
					arg: expr,
					pattern: String(pattern),
					ignoreCase: filter.isCaseSensitive === false,
				}),
			),
		);
	}
	if (filter.type === "alpha-filter") {
		const terms = (filter.terms ?? [])
			.flatMap((term: any) => termValues(term, params))
			.map(String);
		if (!terms.length) return { op: "true" };
		const sensitive = Boolean(filter.isCaseSensitive);
		return or(
			...columns.flatMap(({ expr }): Expr[] => {
				if (filter.wildcard)
					return terms.map(
						(term: string): Expr => ({
							op: "regex",
							arg: expr,
							pattern: wildcardPattern(
								term,
								Boolean(filter.contains),
								Boolean(filter.isWildcardEscapeEnabled),
							),
							ignoreCase: !sensitive,
						}),
					);
				if (filter.contains)
					return terms.map(
						(term: string): Expr => ({
							op: "contains",
							arg: expr,
							value: term,
							caseSensitive: sensitive,
						}),
					);
				return sensitive
					? [{ op: "in", arg: expr, values: terms }]
					: [
							{
								op: "in",
								arg: { op: "lower", arg: expr },
								values: terms.map((term: string) => term.toLowerCase()),
							},
						];
			}),
		);
	}
	throw new Error(`Unsupported filter type: ${filter.type}`);
};

export type Metric = {
	fn: MetricFn;
	expr?: Expr;
	type: string;
	conditional: boolean;
};

export const metricOf = (
	aggregate: string,
	input: Resolved | undefined,
): { fn: MetricFn; type: string; counts: boolean } | undefined => {
	const integral = input
		? ["INTEGER", "LONG", "SHORT", "BYTE"].includes(input.type.toUpperCase())
		: false;
	switch (aggregate) {
		case "COUNT":
			return { fn: input ? "countOf" : "count", type: "LONG", counts: true };
		case "COUNT_DISTINCT":
			return { fn: "countDistinct", type: "LONG", counts: false };
		case "APPROXIMATE_COUNT_DISTINCT":
			return { fn: "distinct", type: "LONG", counts: false };
		case "NULL_COUNT":
			return { fn: "nullCount", type: "LONG", counts: true };
		case "PERCENT_NULL":
			return { fn: "percentNull", type: "DOUBLE", counts: true };
		case "SUM":
			return { fn: "sum", type: integral ? "LONG" : "DOUBLE", counts: false };
		case "MEAN":
			return { fn: "avg", type: "DOUBLE", counts: false };
		case "MIN":
			return { fn: "min", type: input?.type ?? "DOUBLE", counts: false };
		case "MAX":
			return { fn: "max", type: input?.type ?? "DOUBLE", counts: false };
		case "MEDIAN":
			return { fn: "median", type: "DOUBLE", counts: false };
		case "STDEV":
			return { fn: "stddev", type: "DOUBLE", counts: false };
		case "VARIANCE":
			return { fn: "variance", type: "DOUBLE", counts: false };
		default:
			return undefined;
	}
};

const FORBIDDEN_WORD =
	/\b(select|join|attach|detach|copy|install|load|pragma|call|reset|union|except|intersect|values|describe|summarize|export|import|table|lateral|with|from)\b/i;

const FORBIDDEN_CALL =
	/\b(read_[a-z0-9_]*|[a-z0-9_]*_scan|glob|sniff_csv|duckdb_[a-z0-9_]*|parquet_[a-z0-9_]*|iceberg_[a-z0-9_]*|delta_[a-z0-9_]*|getenv|which_secret|load_aws_credentials)\s*\(/i;

const KEYWORD_FROM =
	/\b(extract|trim|substring|overlay)\s*\(\s*[^()]*?\bfrom\b/gi;

const stripLiterals = (sql: string) => {
	let out = "";
	let i = 0;
	while (i < sql.length) {
		const ch = sql[i];
		const next = sql[i + 1];
		if ((ch === "-" && next === "-") || (ch === "/" && next === "*"))
			throw new Error("comments are not allowed in custom expressions");
		if (ch === ";") throw new Error("; is not allowed in custom expressions");
		if (ch === "$" && /^\$[A-Za-z0-9_]*\$/.test(sql.slice(i)))
			throw new Error("dollar quoting is not allowed in custom expressions");
		if (ch === "'" || ch === '"') {
			if (ch === "'" && /[eE]/.test(sql[i - 1] ?? "") && !/[A-Za-z0-9_$]/.test(sql[i - 2] ?? ""))
				throw new Error("escape strings are not allowed in custom expressions");
			let j = i + 1;
			for (;;) {
				if (j >= sql.length) throw new Error("expression has an unterminated quote");
				if (sql[j] === ch && sql[j + 1] === ch) {
					j += 2;
					continue;
				}
				if (sql[j] === ch) break;
				j++;
			}
			out += ch === "'" ? "''" : '"x"';
			i = j + 1;
			continue;
		}
		out += ch;
		i++;
	}
	return out;
};

const assertScalarSql = (sql: string) => {
	const bare = stripLiterals(sql).replace(/\$[A-Za-z_][A-Za-z0-9_]*/g, "$f");
	const plain = bare.replace(KEYWORD_FROM, (_, fn: string) => `${fn}(x,`);
	const word = plain.match(FORBIDDEN_WORD);
	if (word) throw new Error(`${word[1].toLowerCase()} is not allowed in custom expressions`);
	const called = plain.match(FORBIDDEN_CALL);
	if (called) throw new Error(`calling ${called[1].toLowerCase()} is not allowed in custom expressions`);
};

export const sanitizeSqlExpr = (
	raw: string,
	fields: Field[],
	params: Params,
): Resolved => {
	let sql = String(raw ?? "").trim();
	if (!sql) return { expr: lit(null), type: "STRING" };
	try {
		assertScalarSql(sql);
	} catch (error) {
		return {
			expr: { op: "rawSql", sql: "NULL", refused: (error as Error).message },
			type: "STRING",
		};
	}
	for (const [id, val] of Object.entries(params)) {
		const rawVal = unwrap(val);
		if (rawVal === undefined || rawVal === null) continue;
		const token = `$${id}`;
		if (sql.includes(token)) {
			const replacement =
				typeof rawVal === "number"
					? String(rawVal)
					: `'${String(rawVal).replaceAll("'", "''")}'`;
			sql = sql.replaceAll(token, replacement);
		}
	}
	for (const field of [...fields].sort((a, b) => b.name.length - a.name.length)) {
		const token = `$${field.name}`;
		if (sql.includes(token)) {
			sql = sql.replaceAll(token, `"${field.name.replaceAll('"', '""')}"`);
		}
	}
	sql = sql.replace(/\$([a-zA-Z_][a-zA-Z0-9_]*)/g, '"$1"');
	const castMatch = sql.match(/^CAST\s*\(\s*(.+?)\s+AS\s+([a-zA-Z0-9_]+)\s*\)$/i);
	if (castMatch) {
		const targetType = castMatch[2].toUpperCase();
		const innerCol = castMatch[1].trim().replace(/^["'`]|["'`]$/g, "");
		const foundField = fields.find((f) => f.name === innerCol);
		if (foundField) {
			return {
				expr: { op: "cast", arg: col(foundField.name), targetType },
				type: targetType,
			};
		}
		return {
			expr: { op: "cast", arg: { op: "rawSql", sql: castMatch[1] }, targetType },
			type: targetType,
		};
	}
	let inferredType = "STRING";
	if (/^-?\d+$/.test(sql)) inferredType = "INTEGER";
	else if (/^-?\d+\.\d+$/.test(sql)) inferredType = "DOUBLE";
	else if (/^(true|false)$/i.test(sql)) inferredType = "BOOLEAN";
	else if (/(\+|-|\*|\/|%|\babs\b|\bround\b|\bfloor\b|\bceil\b|\bsqrt\b|\bpow\b|\blog\b)/i.test(sql) && !/\bconcat\b|\|\|/i.test(sql)) {
		inferredType = "DOUBLE";
	} else if (/(>=|<=|<>|!=|=|>|<|\bAND\b|\bOR\b|\bNOT\b|\bIS\s+NULL\b|\bIS\s+NOT\s+NULL\b)/i.test(sql)) {
		inferredType = "BOOLEAN";
	} else {
		const plainCol = sql.replace(/^["'`]|["'`]$/g, "");
		const matched = fields.find((f) => f.name === plainCol);
		if (matched) return { expr: col(matched.name), type: matched.type };
	}
	return { expr: { op: "rawSql", sql }, type: inferredType };
};

const resolveExpressionAst = (
	ast: any,
	fields: Field[],
	params: Params,
): Resolved => {
	if (!ast || typeof ast !== "object") return { expr: lit(null), type: "STRING" };
	if (ast.type === "concrete") {
		const value = ast.value;
		return {
			expr: lit(
				value === null || ["string", "number", "boolean"].includes(typeof value)
					? value
					: String(value),
			),
			type: literalType(value),
		};
	}
	if (ast.type === "COLUMN_EXPRESSION") {
		const name =
			typeof ast.value === "string"
				? ast.value
				: (ast.value?.columnName ?? ast.value?.name ?? ast.value?.identifier ?? "");
		return resolveColumn(name, fields);
	}
	if (ast.type === "NULL_LITERAL") return { expr: lit(null), type: "STRING" };
	if (ast.type === "STRING_LITERAL") return { expr: lit(String(ast.value ?? "")), type: "STRING" };
	if (ast.type === "INTEGER_LITERAL") return { expr: lit(Number(ast.value ?? 0)), type: "INTEGER" };
	if (ast.type === "DOUBLE_LITERAL") return { expr: lit(Number(ast.value ?? 0)), type: "DOUBLE" };
	if (ast.type === "BOOLEAN_LITERAL") return { expr: lit(Boolean(ast.value)), type: "BOOLEAN" };
	if (ast.type === "CAST_EXPRESSION") {
		const inner = resolveExpressionAst(ast.expression, fields, params);
		const targetType = String(ast.asType ?? "STRING").toUpperCase();
		return { expr: { op: "cast", arg: inner.expr, targetType }, type: targetType };
	}
	if (ast.type === "UNARY_EXPRESSION") {
		const inner = resolveExpressionAst(ast.expression, fields, params);
		const op = String(ast.operation ?? "").toUpperCase();
		if (op === "NOT") return { expr: not(inner.expr), type: "BOOLEAN" };
		if (op === "IS_NULL") return { expr: { op: "isNull", arg: inner.expr }, type: "BOOLEAN" };
		if (op === "NOT_NULL") return { expr: not({ op: "isNull", arg: inner.expr }), type: "BOOLEAN" };
		if (op === "MINUS") return { expr: { op: "arith", fn: "sub", left: lit(0), right: inner.expr }, type: inner.type };
		return inner;
	}
	if (ast.type === "BINARY_EXPRESSION") {
		const left = resolveExpressionAst(ast.left, fields, params);
		const right = resolveExpressionAst(ast.right, fields, params);
		const op = String(ast.operation ?? "").toUpperCase();
		const arith: Record<string, "add" | "sub" | "mul" | "div" | "mod"> = {
			ADD: "add",
			SUBTRACT: "sub",
			MULTIPLY: "mul",
			DIVIDE: "div",
			MODULUS: "mod",
		};
		if (op === "CONCATENATE") return { expr: { op: "func", fn: op, args: [left.expr, right.expr] }, type: "STRING" };
		if (arith[op]) return { expr: { op: "arith", fn: arith[op], left: left.expr, right: right.expr }, type: binaryResultType(op, left.type, right.type) };
		if (op === "AND") return { expr: and(left.expr, right.expr), type: "BOOLEAN" };
		if (op === "OR") return { expr: or(left.expr, right.expr), type: "BOOLEAN" };
		if (op === "IS") return { expr: { op: "eq", left: left.expr, right: right.expr }, type: "BOOLEAN" };
		if (op === "IS_NOT") return { expr: { op: "ne", left: left.expr, right: right.expr }, type: "BOOLEAN" };
		if (op === "LIKE" || op === "RLIKE") return { expr: { op: "regex", arg: left.expr, pattern: right.expr.op === "lit" ? String(right.expr.value ?? "") : ".*" }, type: "BOOLEAN" };
		const cmp = comparisons[op as keyof typeof comparisons];
		if (cmp) return { expr: { op: cmp, left: left.expr, right: right.expr }, type: "BOOLEAN" } as Resolved;
	}
	if (ast.type === "IN_EXPRESSION") {
		const input = resolveExpressionAst(ast.expression, fields, params);
		const values = (ast.objectsToCompare ?? [])
			.map((item: any) => resolveExpressionAst(item, fields, params).expr)
			.filter((expr: Expr) => expr.op === "lit")
			.map((expr: Extract<Expr, { op: "lit" }>) => expr.value)
			.filter((value: unknown): value is string | number | boolean => value !== null);
		const expr = { op: "in", arg: input.expr, values } as Expr;
		return { expr: ast.not ? not(expr) : expr, type: "BOOLEAN" };
	}
	if (ast.type === "CASE_EXPRESSION") {
		const whens = ast.whens ?? [];
		const thens = ast.thens ?? [];
		let fallback = ast.elze ? resolveExpressionAst(ast.elze, fields, params).expr : lit(null);
		for (let index = whens.length - 1; index >= 0; index--) {
			const cond = resolveExpressionAst(whens[index], fields, params).expr;
			const yes = resolveExpressionAst(thens[index], fields, params);
			fallback = { op: "when", cond, yes: yes.expr, no: fallback };
		}
		const firstThen = thens[0] ? resolveExpressionAst(thens[0], fields, params).type : "STRING";
		return { expr: fallback, type: firstThen };
	}
	if (ast.type === "FUNCTION_EXPRESSION") {
		const fn = String(ast.function ?? "").toUpperCase();
		const args = (ast.arguments ?? []).map((arg: any) =>
			resolveExpressionAst(arg, fields, params),
		);
		const aggregateMap: Record<string, WindowFn> = {
			SUM: "sum",
			MEAN: "avg",
			AVG: "avg",
			MIN: "min",
			MAX: "max",
			STDEV: "stddev",
			STDDEV: "stddev",
			VARIANCE: "variance",
		};
		if (ast.window && aggregateMap[fn]) {
			const orderByAst = ast.window.orderBys?.[0]?.column;
			const orderBy = orderByAst
				? resolveExpressionAst(orderByAst, fields, params).expr
				: (args[0]?.expr ?? lit(1));
			const partitionByAst = ast.window.partitionBy?.columns?.[0];
			return {
				expr: {
					op: "window",
					fn: aggregateMap[fn],
					arg: args[0]?.expr ?? lit(1),
					orderBy,
					partitionBy: partitionByAst
						? resolveExpressionAst(partitionByAst, fields, params).expr
						: undefined,
				},
				type: "DOUBLE",
			};
		}
		const booleanFns = new Set(["CONTAINS", "STARTS_WITH", "ENDS_WITH"]);
		const numericFns = new Set(["ABS", "ROUND", "FLOOR", "CEIL", "CEILING", "SQRT", "POW", "POWER", "LOG", "LENGTH"]);
		return {
			expr: { op: "func", fn, args: args.map((arg) => arg.expr) },
			type: booleanFns.has(fn) ? "BOOLEAN" : numericFns.has(fn) ? "DOUBLE" : "STRING",
		};
	}
	return { expr: lit(null), type: "STRING" };
};

export const resolveColumnInfoExpr = (
	info: any,
	fields: Field[],
	params: Params,
): Resolved => {
	const cls = String(info?.["@class"] ?? info?.type ?? "");
	if (info?.expressionAst) return resolveExpressionAst(info.expressionAst, fields, params);
	if (
		cls.includes("ExpressionColumnInfo") ||
		typeof info?.expression === "string"
	) {
		return sanitizeSqlExpr(info.expression, fields, params);
	}
	if (cls.includes("BinaryNumericColumnInfo")) {
		const left = resolveColumn(info.left, fields);
		const right = resolveColumn(info.right, fields);
		const opMap: Record<string, "add" | "sub" | "mul" | "div" | "mod"> = {
			SUM: "add",
			DIFFERENCE: "sub",
			PRODUCT: "mul",
			QUOTIENT: "div",
			MODULO: "mod",
		};
		return {
			expr: {
				op: "arith",
				fn: opMap[info.operation] ?? "add",
				left: left.expr,
				right: right.expr,
			},
			type: "DOUBLE",
		};
	}
	if (cls.includes("BinaryNumericConstantColumnInfo")) {
		const left = resolveColumn(info.left, fields);
		const rightVal = Number(info.right ?? 0);
		const opMap: Record<string, "add" | "sub" | "mul" | "div" | "mod"> = {
			SUM: "add",
			DIFFERENCE: "sub",
			PRODUCT: "mul",
			QUOTIENT: "div",
			MODULO: "mod",
		};
		return {
			expr: {
				op: "arith",
				fn: opMap[info.operation] ?? "add",
				left: left.expr,
				right: lit(Number.isFinite(rightVal) ? rightVal : 0),
			},
			type: "DOUBLE",
		};
	}
	if (cls.includes("WindowFunctionColumnInfo")) {
		const arg = resolveColumn(info.column, fields);
		const orderBy = info.orderBy
			? resolveColumn(info.orderBy, fields).expr
			: arg.expr;
		const partitionBy = info.partitionBy
			? resolveColumn(info.partitionBy, fields).expr
			: undefined;
		const fnMap: Record<string, WindowFn> = {
			SUM: "sum",
			MEAN: "avg",
			AVG: "avg",
			MIN: "min",
			MAX: "max",
			STDEV: "stddev",
			VARIANCE: "variance",
		};
		return {
			expr: {
				op: "window",
				fn: fnMap[info.aggregateType] ?? "sum",
				arg: arg.expr,
				orderBy,
				partitionBy,
			},
			type: "DOUBLE",
		};
	}
	if (
		cls.includes("ParsedDateTimeColumnInfo") ||
		info?.type === "parsedDateTime"
	) {
		const src = info.source
			? resolveColumn(info.source, fields)
			: resolveColumn({ name: info.columnName, identifier: info.columnName }, fields);
		return {
			expr: {
				op: "parseDate",
				arg: src.expr,
				format: String(info.format ?? "yyyy-MM-dd"),
				timezone: info.timeZone ?? info.timezone,
			},
			type: "TIMESTAMP",
		};
	}
	if (cls.includes("ParsedNumberColumnInfo")) {
		const src = resolveColumn(info.source, fields);
		return {
			expr: {
				op: "parseNumber",
				arg: src.expr,
				commaDecimal: Boolean(info.useCommaAsDecimalSeparator),
			},
			type: "DOUBLE",
		};
	}
	if (info?.type === "renamedColumn") {
		const src = resolveColumn(
			{ name: info.columnName, identifier: info.columnName },
			fields,
		);
		return src;
	}
	if (info?.type === "retypedColumn") {
		const src = resolveColumn(
			{ name: info.columnName, identifier: info.columnName },
			fields,
		);
		const targetType = String(info.newType ?? info.targetType ?? "STRING").toUpperCase();
		return {
			expr: { op: "cast", arg: src.expr, targetType },
			type: targetType,
		};
	}
	if (info?.type === "hashedValue") {
		const src = resolveColumn(
			{ name: info.columnName, identifier: info.columnName },
			fields,
		);
		return {
			expr: { op: "cast", arg: src.expr, targetType: "STRING" },
			type: "STRING",
		};
	}
	return resolveColumn(info, fields);
};
