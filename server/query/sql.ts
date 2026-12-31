import type { Expr, MetricFn, Plan, TimePart, TimeUnit } from "./plan";

export type Dialect = "clickhouse" | "duckdb" | "postgres" | "sqlite";

export type Translated = {
	sql: string;
	params: unknown[] | Record<string, unknown>;
	raw: string[];
};

export const quoteIdent = (dialect: Dialect, name: string) =>
	dialect === "clickhouse"
		? `\`${name.replaceAll("\\", "\\\\").replaceAll("`", "\\`")}\``
		: `"${name.replaceAll('"', '""')}"`;

export const quoteTable = (dialect: Dialect, ref: string) =>
	ref
		.split(".")
		.map((part) => quoteIdent(dialect, part))
		.join(".");

export const quoteString = (dialect: Dialect, value: string) =>
	dialect === "clickhouse"
		? `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`
		: `'${value.replaceAll("'", "''")}'`;

type Query = {
	from: string;
	where: string[];
	select?: string[];
	groupBy?: string[];
	orderBy?: string[];
	limit?: number;
	offset?: number;
	aggregated?: boolean;
};

const integer = (value: number) => {
	if (!Number.isInteger(value) || value < 0)
		throw new Error(`invalid limit ${value}`);
	return value;
};

const number = (value: number) => {
	if (!Number.isFinite(value)) throw new Error(`invalid number ${value}`);
	return String(value);
};

export const likeEscape = (value: string) =>
	value.replace(/[\\%_]/g, "\\$&");

export const textSearchVector = (columns: string[]) =>
	`to_tsvector('simple'::regconfig, ${columns.map((c) => `coalesce(CAST(${c} AS TEXT), '')`).join(" || ' ' || ")})`;

export const translate = (
	plan: Plan,
	dialect: Dialect,
	source: (dataset: string, node?: Extract<Plan, { kind: "scan" }>) => string,
): Translated => {
	const positional: unknown[] = [];
	const named: Record<string, unknown> = {};
	const raw: string[] = [];
	let aliasCount = 0;
	const ident = (name: string) => quoteIdent(dialect, name);

	const param = (value: string | number | boolean | null) => {
		if (value === null) return "NULL";
		if (dialect === "clickhouse") {
			const name = `p${Object.keys(named).length}`;
			named[name] = typeof value === "boolean" ? Number(value) : value;
			const type =
				typeof value === "string"
					? "String"
					: typeof value === "boolean"
						? "UInt8"
						: Number.isInteger(value)
							? "Int64"
							: "Float64";
			return `{${name}:${type}}`;
		}
		positional.push(value);
		return `${dialect === "sqlite" ? "?" : "$"}${positional.length}`;
	};

	const text = (sql: string) =>
		dialect === "clickhouse"
			? `toString(${sql})`
			: `CAST(${sql} AS ${dialect === "duckdb" ? "VARCHAR" : "TEXT"})`;
	const bool = (value: boolean) =>
		dialect === "clickhouse" || dialect === "sqlite"
			? value
				? "1"
				: "0"
			: value
				? "TRUE"
				: "FALSE";

	const expr = (e: Expr): string => {
		switch (e.op) {
			case "col":
				return ident(e.name);
			case "lit":
				return param(e.value);
			case "true":
				return bool(true);
			case "false":
				return bool(false);
			case "eq":
				return `(${expr(e.left)} = ${expr(e.right)})`;
			case "ne":
				return `(${expr(e.left)} <> ${expr(e.right)})`;
			case "lt":
				return `(${expr(e.left)} < ${expr(e.right)})`;
			case "lte":
				return `(${expr(e.left)} <= ${expr(e.right)})`;
			case "gt":
				return `(${expr(e.left)} > ${expr(e.right)})`;
			case "gte":
				return `(${expr(e.left)} >= ${expr(e.right)})`;
			case "in":
				return e.values.length
					? `(${expr(e.arg)} IN (${e.values.map(param).join(", ")}))`
					: bool(false);
			case "inPlan":
				return `(${expr(e.arg)} IN (${render(build(e.plan))}))`;
			case "and":
				return `(${e.args.map(expr).join(" AND ")})`;
			case "or":
				return `(${e.args.map(expr).join(" OR ")})`;
			case "not":
				return dialect === "clickhouse"
					? `(NOT ifNull(${expr(e.arg)}, 0))`
					: `(NOT coalesce(${expr(e.arg)}, ${bool(false)}))`;
			case "isNull":
				return `(${expr(e.arg)} IS NULL)`;
			case "notEmpty": {
				const inner = expr(e.arg);
				return `(${inner} IS NOT NULL AND ${text(inner)} <> '')`;
			}
			case "contains": {
				const inner = text(expr(e.arg));
				if (e.caseSensitive) {
					if (dialect === "clickhouse")
						return `(position(${inner}, ${param(e.value)}) > 0)`;
					if (dialect === "duckdb")
						return `contains(${inner}, ${param(e.value)})`;
					if (dialect === "sqlite")
						return `(instr(${inner}, ${param(e.value)}) > 0)`;
					return `(strpos(${inner}, ${param(e.value)}) > 0)`;
				}
				if (dialect === "clickhouse")
					return `(positionCaseInsensitiveUTF8(${inner}, ${param(e.value)}) > 0)`;
				if (dialect === "duckdb")
					return `contains(lower(${inner}), lower(${param(e.value)}))`;
				if (dialect === "sqlite")
					return `(instr(lower(${inner}), lower(${param(e.value)})) > 0)`;
				return `(lower(${inner}) LIKE lower(${param(`%${likeEscape(e.value)}%`)}))`;
			}
			case "regex": {
				const inner = text(expr(e.arg));
				if (dialect === "sqlite")
					return `fossantir_regexp_like(${inner}, ${param(e.pattern)}, ${param(e.ignoreCase ? "is" : "s")})`;
				if (dialect === "clickhouse")
					return `match(${inner}, ${param(`(?${e.ignoreCase ? "is" : "s"})${e.pattern}`)})`;
				if (dialect === "duckdb")
					return `regexp_matches(${inner}, ${param(`(?${e.ignoreCase ? "is" : "s"})${e.pattern}`)})`;
				return `(${inner} ${e.ignoreCase ? "~*" : "~"} ${param(e.pattern)})`;
			}
			case "lower": {
				const inner = text(expr(e.arg));
				return dialect === "clickhouse"
					? `lowerUTF8(${inner})`
					: `lower(${inner})`;
			}
			case "when":
				return `(CASE WHEN ${expr(e.cond)} THEN ${expr(e.yes)}${e.no ? ` ELSE ${expr(e.no)}` : ""} END)`;
			case "timeBucket":
				return timeBucket(expr(e.arg), e.unit, zone(e.tz));
			case "timePart":
				return timePart(expr(e.arg), e.part, zone(e.tz));
			case "startsWith": {
				const inner = text(expr(e.arg));
				if (dialect === "clickhouse")
					return `startsWith(lowerUTF8(${inner}), lowerUTF8(${param(e.value)}))`;
				if (dialect === "duckdb")
					return `starts_with(lower(${inner}), lower(${param(e.value)}))`;
				if (dialect === "postgres")
					return `(lower(${inner}) LIKE lower(${param(`${likeEscape(e.value)}%`)}))`;
				const length = param(e.value);
				const prefix = param(e.value);
				return `(substr(lower(${inner}), 1, length(${length})) = lower(${prefix}))`;
			}
			case "bucket": {
				const origin = number(e.origin ?? 0);
				return `(floor((${expr(e.arg)} - ${origin}) / ${number(e.width)}) * ${number(e.width)} + ${origin})`;
			}
			case "geohash": {
				const bits = Math.max(1, Math.min(12, Math.floor(e.precision))) * 5;
				const lonBits = Math.ceil(bits / 2);
				const latBits = bits - lonBits;
				const index = (value: Expr, low: number, span: number, count: number) =>
					`CAST(floor((${expr(value)} - (${low})) / ${span} * ${2 ** count}) AS BIGINT)`;
				const lon = index(e.lon, -180, 360, lonBits);
				const lat = index(e.lat, -90, 180, latBits);
				const bit = (source: string, shift: number, position: number) =>
					dialect === "clickhouse"
						? `bitShiftLeft(bitAnd(bitShiftRight(${source}, ${shift}), 1), ${position})`
						: `(((${source} >> ${shift}) & 1) << ${position})`;
				const terms = Array.from({ length: bits }, (_, step) => {
					const position = bits - 1 - step;
					const isLon = step % 2 === 0;
					const shift = isLon
						? lonBits - 1 - step / 2
						: latBits - 1 - (step - 1) / 2;
					return bit(isLon ? lon : lat, shift, position);
				});
				const inRange = `${expr(e.lat)} >= -90 AND ${expr(e.lat)} < 90 AND ${expr(e.lon)} >= -180 AND ${expr(e.lon)} < 180`;
				return `(CASE WHEN ${inRange} THEN ${terms.join(" + ")} END)`;
			}
			case "epochMs": {
				const inner = expr(e.arg);
				if (dialect === "clickhouse")
					return `toUnixTimestamp64Milli(toDateTime64(${inner}, 3, 'UTC'))`;
				if (dialect === "duckdb")
					return `epoch_ms(CAST(${inner} AS TIMESTAMPTZ))`;
				if (dialect === "sqlite")
					return `(CAST(strftime('%s', ${inner}) AS INTEGER) * 1000)`;
				return `CAST(extract(epoch from CAST(${inner} AS timestamptz)) * 1000 AS bigint)`;
			}
			case "monthIndex": {
				const inner = expr(e.arg);
				if (dialect === "clickhouse")
					return `(toYear(toDateTime64(${inner}, 3, 'UTC')) * 12 + toMonth(toDateTime64(${inner}, 3, 'UTC')) - 1)`;
				if (dialect === "duckdb")
					return `(year(CAST(${inner} AS TIMESTAMPTZ)) * 12 + month(CAST(${inner} AS TIMESTAMPTZ)) - 1)`;
				if (dialect === "sqlite")
					return `(CAST(strftime('%Y', ${inner}) AS INTEGER) * 12 + CAST(strftime('%m', ${inner}) AS INTEGER) - 1)`;
				return `CAST(extract(year from CAST(${inner} AS timestamptz) AT TIME ZONE 'UTC') * 12 + extract(month from CAST(${inner} AS timestamptz) AT TIME ZONE 'UTC') - 1 AS bigint)`;
			}
			case "arith": {
				const l = expr(e.left);
				const r = expr(e.right);
				if (e.fn === "add") return `(${l} + ${r})`;
				if (e.fn === "sub") return `(${l} - ${r})`;
				if (e.fn === "mul") return `(${l} * ${r})`;
				if (e.fn === "div") return `(${l} / NULLIF(${r}, 0))`;
				return `(${l} % NULLIF(${r}, 0))`;
			}
			case "cast": {
				const inner = expr(e.arg);
				const upper = e.targetType.toUpperCase();
				const map: Record<string, string> = {
					INTEGER: "INTEGER",
					LONG: "BIGINT",
					SHORT: "SMALLINT",
					BYTE: "TINYINT",
					DOUBLE: "DOUBLE",
					FLOAT: "FLOAT",
					DECIMAL: "DOUBLE",
					STRING: dialect === "duckdb" ? "VARCHAR" : "TEXT",
					BOOLEAN: "BOOLEAN",
					DATE: "DATE",
					TIMESTAMP: "TIMESTAMP",
				};
				const sqlType = map[upper] ?? (dialect === "duckdb" ? "VARCHAR" : "TEXT");
				return dialect === "duckdb"
					? `TRY_CAST(${inner} AS ${sqlType})`
					: `CAST(${inner} AS ${sqlType})`;
			}
			case "concatWs": {
				const delim = param(e.delimiter);
				const parts = e.args.map((a) => text(expr(a)));
				if (!parts.length) return quoteString(dialect, "");
				return `concat_ws(${delim}, ${parts.join(", ")})`;
			}
			case "splitPart": {
				const inner = text(expr(e.arg));
				const idx = Math.max(1, Math.floor(e.index) + 1);
				if (e.isRegex && dialect === "duckdb") {
					return `regexp_split_to_array(${inner}, ${param(e.delimiter)})[${idx}]`;
				}
				return `split_part(${inner}, ${param(e.delimiter)}, ${idx})`;
			}
			case "replace": {
				const raw = expr(e.arg);
				const inner = text(raw);
				const rep = param(e.replacement);
				if (e.findType === "null") {
					return `COALESCE(${inner}, ${rep})`;
				}
				if (e.findType === "emptyStrings") {
					return `(CASE WHEN ${raw} IS NOT NULL AND ${inner} = '' THEN ${rep} ELSE ${inner} END)`;
				}
				if (e.findType === "exactStringCaseSensitive") {
					return `replace(${inner}, ${param(e.pattern)}, ${rep})`;
				}
				if (e.findType === "exactStringCaseInsensitive") {
					const escaped = e.pattern.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
					if (dialect === "duckdb")
						return `regexp_replace(${inner}, ${param(escaped)}, ${rep}, 'gi')`;
					return `regexp_replace(${inner}, ${param(escaped)}, ${rep}, 'gi')`;
				}
				if (dialect === "duckdb")
					return `regexp_replace(${inner}, ${param(e.pattern)}, ${rep}, 'g')`;
				return `regexp_replace(${inner}, ${param(e.pattern)}, ${rep}, 'g')`;
			}
			case "parseDate": {
				const inner = text(expr(e.arg));
				if (dialect === "duckdb") {
					const fmt = e.format
						.replace(/yyyy/gi, "%Y")
						.replace(/yy/gi, "%y")
						.replace(/MM/g, "%m")
						.replace(/dd/gi, "%d")
						.replace(/HH/g, "%H")
						.replace(/hh/g, "%I")
						.replace(/mm/g, "%M")
						.replace(/ss/gi, "%S");
					if (fmt.includes("%")) {
						return `COALESCE(CAST(try_strptime(${inner}, ${param(fmt)}) AS VARCHAR), CAST(TRY_CAST(${inner} AS TIMESTAMP) AS VARCHAR), ${inner})`;
					}
					return `COALESCE(CAST(TRY_CAST(${inner} AS TIMESTAMP) AS VARCHAR), ${inner})`;
				}
				return inner;
			}
			case "parseNumber": {
				const inner = text(expr(e.arg));
				const cleaned = e.commaDecimal
					? `replace(replace(${inner}, '.', ''), ',', '.')`
					: `replace(${inner}, ',', '')`;
				return dialect === "duckdb"
					? `TRY_CAST(${cleaned} AS DOUBLE)`
					: `CAST(${cleaned} AS DOUBLE PRECISION)`;
			}
			case "window": {
				const fnSql =
					e.fn === "stddev"
						? "stddev_samp"
						: e.fn === "variance"
							? "var_samp"
							: e.fn;
				const partSql = e.partitionBy
					? `PARTITION BY ${expr(e.partitionBy)} `
					: "";
				const ordSql = `ORDER BY ${expr(e.orderBy)} ASC`;
				return `${fnSql}(${expr(e.arg)}) OVER (${partSql}${ordSql} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`;
			}
			case "func": {
				const args = e.args.map(expr);
				const textArg = (index: number) => text(args[index] ?? param(""));
				const numberArg = (index: number) => args[index] ?? param(0);
				switch (e.fn) {
					case "CONCATENATE":
					case "CONCAT":
						return dialect === "sqlite"
							? `(${args.map((arg) => `COALESCE(${text(arg)}, '')`).join(" || ")})`
							: `concat(${args.map((arg) => `COALESCE(${text(arg)}, '')`).join(", ")})`;
					case "LOWER":
						return dialect === "clickhouse"
							? `lowerUTF8(${textArg(0)})`
							: `lower(${textArg(0)})`;
					case "UPPER":
						return dialect === "clickhouse"
							? `upperUTF8(${textArg(0)})`
							: `upper(${textArg(0)})`;
					case "TRIM":
						return `trim(${textArg(0)})`;
					case "LENGTH":
						return `length(${textArg(0)})`;
					case "ABS":
						return `abs(${numberArg(0)})`;
					case "ROUND":
						return args.length > 1
							? `round(${numberArg(0)}, ${numberArg(1)})`
							: `round(${numberArg(0)})`;
					case "FLOOR":
						return `floor(${numberArg(0)})`;
					case "CEIL":
					case "CEILING":
						return `ceil(${numberArg(0)})`;
					case "SQRT":
						return `sqrt(${numberArg(0)})`;
					case "POW":
					case "POWER":
						return `power(${numberArg(0)}, ${numberArg(1)})`;
					case "LOG":
						return args.length > 1
							? `log(${numberArg(0)}, ${numberArg(1)})`
							: `ln(${numberArg(0)})`;
					case "SUBSTRING":
						return `substring(${textArg(0)}, ${numberArg(1)}, ${numberArg(2)})`;
					case "CONTAINS":
						return expr({
							op: "contains",
							arg: e.args[0] ?? { op: "lit", value: "" },
							value: e.args[1]?.op === "lit" ? String(e.args[1].value ?? "") : "",
						});
					default:
						throw new Error(`unsupported expression function ${e.fn}`);
				}
			}
			case "textSearch": {
				const terms = e.terms.filter((term) => /[\p{L}\p{N}]/u.test(term));
				if (!terms.length || !e.args.length) return bool(false);
				if (dialect === "postgres") {
					const query = terms
						.map(
							(term) =>
								`${term
									.replace(/[^\p{L}\p{N}]+/gu, " ")
									.trim()
									.split(/\s+/)
									.join(" <-> ")}:*`,
						)
						.join(" | ");
					return `(${textSearchVector(e.args.map(expr))} @@ to_tsquery('simple', ${param(query)}))`;
				}
				return expr({
					op: "or",
					args: terms.flatMap((term) =>
						e.args.map((arg): Expr => ({ op: "contains", arg, value: term })),
					),
				});
			}
			case "rawSql":
				if (e.refused) throw new Error(e.refused);
				raw.push(e.sql);
				return `(${e.sql})`;
			case "over": {
				const args = e.args.map(expr);
				const names: Record<string, string> = {
					rowNumber: "row_number",
					rank: "rank",
					denseRank: "dense_rank",
					percentRank: "percent_rank",
					ntile: "ntile",
					lag: "lag",
					lead: "lead",
					first: "first_value",
					last: "last_value",
					sum: "sum",
					avg: "avg",
					min: "min",
					max: "max",
					count: "count",
				};
				const inner =
					e.fn === "count" && !args.length ? "count(*)" : `${names[e.fn]}(${args.join(", ")})`;
				const parts = [
					e.partitionBy.length
						? `PARTITION BY ${e.partitionBy.map(expr).join(", ")}`
						: "",
					e.orderBy.length
						? `ORDER BY ${e.orderBy.map((k) => `${expr(k.expr)} ${k.desc ? "DESC" : "ASC"}`).join(", ")}`
						: "",
					e.frame === "partition"
						? "ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING"
						: e.frame === "running"
							? "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW"
							: "",
				].filter(Boolean);
				return `${inner} OVER (${parts.join(" ")})`;
			}
		}
	};

	const zone = (tz?: string) => {
		const name = tz && tz !== "Z" ? tz : "UTC";
		if (!/^[A-Za-z0-9_+\-/]+$/.test(name))
			throw new Error(`invalid time zone ${name}`);
		return name;
	};

	const timeBucket = (inner: string, unit: TimeUnit, tz: string) => {
		const zoneLit = quoteString(dialect, tz);
		if (dialect === "clickhouse") {
			const local = `toTimeZone(toDateTime64(${inner}, 3, 'UTC'), ${zoneLit})`;
			const start = {
				second: `toDateTime(${local}, ${zoneLit})`,
				minute: `toStartOfMinute(${local})`,
				hour: `toStartOfHour(${local})`,
				day: `toStartOfDay(${local})`,
				week: `toStartOfWeek(${local}, 0)`,
				weekMonday: `toStartOfWeek(${local}, 1)`,
				month: `toStartOfMonth(${local})`,
				year: `toStartOfYear(${local})`,
			}[unit];
			return `(toUnixTimestamp(toDateTime(${start}, ${zoneLit})) * 1000)`;
		}
		if (dialect === "sqlite")
			return `fossantir_time_bucket(${inner}, ${param(unit)}, ${param(tz)})`;
		const local = `(CAST(${inner} AS ${dialect === "duckdb" ? "TIMESTAMPTZ" : "timestamptz"}) AT TIME ZONE ${zoneLit})`;
		const trunc =
			unit === "week"
				? `(date_trunc('week', ${local} + INTERVAL '1 day') - INTERVAL '1 day')`
				: `date_trunc('${unit === "weekMonday" ? "week" : unit}', ${local})`;
		const instant = `(${trunc} AT TIME ZONE ${zoneLit})`;
		return dialect === "duckdb"
			? `epoch_ms(${instant})`
			: `CAST(extract(epoch from ${instant}) * 1000 AS bigint)`;
	};

	const timePart = (inner: string, part: TimePart, tz: string) => {
		const zoneLit = quoteString(dialect, tz);
		if (dialect === "clickhouse") {
			const local = `toTimeZone(toDateTime64(${inner}, 3, 'UTC'), ${zoneLit})`;
			return {
				hourOfDay: `toHour(${local})`,
				dayOfWeek: `toDayOfWeek(${local})`,
				dayOfMonth: `toDayOfMonth(${local})`,
				dayOfYear: `toDayOfYear(${local})`,
				weekOfYear: `toISOWeek(${local})`,
				monthOfYear: `toMonth(${local})`,
			}[part];
		}
		if (dialect === "sqlite")
			return `fossantir_time_part(${inner}, ${param(part)}, ${param(tz)})`;
		const local = `(CAST(${inner} AS ${dialect === "duckdb" ? "TIMESTAMPTZ" : "timestamptz"}) AT TIME ZONE ${zoneLit})`;
		const field = {
			hourOfDay: "hour",
			dayOfWeek: "isodow",
			dayOfMonth: "day",
			dayOfYear: "doy",
			weekOfYear: "week",
			monthOfYear: "month",
		}[part];
		return `CAST(extract(${field} from ${local}) AS ${dialect === "duckdb" ? "BIGINT" : "bigint"})`;
	};

	const metric = (fn: MetricFn, arg?: Expr) => {
		if (fn === "count")
			return dialect === "clickhouse" ? "count()" : "count(*)";
		const inner = arg ? expr(arg) : "*";
		if (fn === "countOf") return `count(${inner})`;
		if (fn === "countDistinct")
			return dialect === "clickhouse"
				? `uniqExact(${inner})`
				: `count(DISTINCT ${inner})`;
		if (fn === "median") {
			if (dialect === "sqlite")
				throw new Error("median is not supported on sqlite");
			if (dialect === "postgres")
				return `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${inner})`;
			return `median(${inner})`;
		}
		if (fn === "stddev")
			return dialect === "clickhouse"
				? `stddevSamp(${inner})`
				: `stddev_samp(${inner})`;
		if (fn === "variance")
			return dialect === "clickhouse"
				? `varSamp(${inner})`
				: `var_samp(${inner})`;
		if (fn === "nullCount") return `(count(*) - count(${inner}))`;
		if (fn === "percentNull")
			return `((count(*) - count(${inner})) * 100.0 / nullif(count(*), 0))`;
		if (fn === "distinct") {
			if (dialect === "clickhouse") return `uniq(${inner})`;
			if (dialect === "duckdb") return `approx_count_distinct(${inner})`;
			return `count(DISTINCT ${inner})`;
		}
		return `${fn}(${inner})`;
	};

	const wrap = (q: Query): Query => ({
		from: `(${render(q)}) AS ${ident(`t${aliasCount++}`)}`,
		where: [],
	});

	const build = (p: Plan): Query => {
		if (p.kind === "scan") return { from: source(p.dataset, p), where: [] };
		if (p.kind === "join") {
			const left = `(${render(build(p.left))}) AS ${ident("l")}`;
			const right = `(${render(build(p.right))}) AS ${ident("r")}`;
			const joinOp = p.matchAny ? " OR " : " AND ";
			const on = p.on
				.map(
					([a, b]) => `${ident("l")}.${ident(a)} = ${ident("r")}.${ident(b)}`,
				)
				.join(joinOp);
			const select = p.selectColumns?.length
				? p.selectColumns.map(
						(c) =>
							`${ident(c.side === "left" ? "l" : "r")}.${ident(c.col)} AS ${ident(c.alias)}`,
					)
				: undefined;
			if (p.type === "semi" || p.type === "anti") {
				const kw = p.type === "semi" ? "EXISTS" : "NOT EXISTS";
				return {
					from: left,
					select,
					where: [
						`${kw} (SELECT 1 FROM ${right} WHERE ${on || bool(true)})`,
					],
				};
			}
			const joinKw =
				p.type === "left"
					? "LEFT"
					: p.type === "right"
						? "RIGHT"
						: p.type === "full"
							? "FULL OUTER"
							: "INNER";
			return {
				from: `${left} ${joinKw} JOIN ${right} ON ${on || bool(true)}`,
				select,
				where: [],
			};
		}
		if (p.kind === "setOp") {
			const leftSql = render(build(p.left));
			const rightSql = render(build(p.right));
			const opMap: Record<string, string> = {
				UNION: dialect === "duckdb" && p.byName ? "UNION ALL BY NAME" : "UNION ALL",
				UNION_DISTINCT:
					dialect === "duckdb" && p.byName ? "UNION BY NAME" : "UNION",
				INTERSECT: "INTERSECT",
				SUBTRACT: "EXCEPT",
			};
			const sqlOp = opMap[p.operation] ?? "UNION ALL";
			return {
				from: `((${leftSql}) ${sqlOp} (${rightSql})) AS ${ident(`t${aliasCount++}`)}`,
				where: [],
			};
		}
		if (p.kind === "unpivot") {
			const baseSql = render(build(p.input));
			const baseAlias = ident(`u${aliasCount++}`);
			const keepSql = p.keepColumns.map((k) => `${baseAlias}.${ident(k)}`);
			if (!p.unpivotColumns.length) {
				return {
					from: `(${baseSql}) AS ${baseAlias}`,
					select: [
						...keepSql,
						`CAST(NULL AS VARCHAR) AS ${ident(p.nameCol)}`,
						`CAST(NULL AS VARCHAR) AS ${ident(p.valueCol)}`,
					],
					where: [],
				};
			}
			const branches = p.unpivotColumns.map((uCol) => {
				const cols = [
					...keepSql,
					`${quoteString(dialect, uCol)} AS ${ident(p.nameCol)}`,
					`${text(`${baseAlias}.${ident(uCol)}`)} AS ${ident(p.valueCol)}`,
				];
				return `SELECT ${cols.join(", ")} FROM (${baseSql}) AS ${baseAlias}`;
			});
			return {
				from: `(${branches.join(" UNION ALL ")}) AS ${ident(`t${aliasCount++}`)}`,
				where: [],
			};
		}
		const inner = build(p.input);
		if (p.kind === "filter") {
			const q =
				inner.select || inner.aggregated || inner.limit !== undefined
					? wrap(inner)
					: inner;
			return { ...q, where: [...q.where, expr(p.where)] };
		}
		if (p.kind === "project") {
			const q =
				inner.select || inner.aggregated || inner.limit !== undefined
					? wrap(inner)
					: inner;
			return {
				...q,
				select: p.columns.map((c) =>
					c.expr.op === "col" && c.expr.name === c.name
						? ident(c.name)
						: `${expr(c.expr)} AS ${ident(c.name)}`,
				),
			};
		}
		if (p.kind === "aggregate") {
			const q =
				inner.select || inner.aggregated || inner.limit !== undefined
					? wrap(inner)
					: { ...inner, orderBy: undefined };
			const groups = p.groupBy.map((g) => expr(g.expr));
			return {
				...q,
				aggregated: true,
				groupBy: groups.length ? groups : undefined,
				select: [
					...groups.map((g, i) =>
						g === ident(p.groupBy[i].name)
							? g
							: `${g} AS ${ident(p.groupBy[i].name)}`,
					),
					...p.metrics.map(
						(m) => `${metric(m.fn, m.expr)} AS ${ident(m.name)}`,
					),
				],
			};
		}
		if (p.kind === "sort") {
			const q = inner.limit !== undefined ? wrap(inner) : inner;
			return {
				...q,
				orderBy: p.keys.map(
					(k) =>
						`${expr(k.expr)} ${k.desc ? "DESC" : "ASC"}${dialect === "sqlite" ? "" : k.desc ? " NULLS LAST" : " NULLS FIRST"}`,
				),
			};
		}
		const q = inner.limit !== undefined ? wrap(inner) : inner;
		return {
			...q,
			limit: integer(p.limit),
			offset: p.offset ? integer(p.offset) : undefined,
		};
	};

	const render = (q: Query) =>
		[
			`SELECT ${q.select?.join(", ") ?? "*"} FROM ${q.from}`,
			q.where.length ? `WHERE ${q.where.join(" AND ")}` : "",
			q.groupBy ? `GROUP BY ${q.groupBy.join(", ")}` : "",
			q.orderBy?.length ? `ORDER BY ${q.orderBy.join(", ")}` : "",
			q.limit !== undefined ? `LIMIT ${q.limit}` : "",
			q.offset ? `OFFSET ${q.offset}` : "",
		]
			.filter(Boolean)
			.join(" ");

	const sql = render(build(plan));
	return { sql, params: dialect === "clickhouse" ? named : positional, raw };
};
