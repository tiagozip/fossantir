import { describe, expect, test } from "bun:test";
import { duckdb } from "../query/connections";
import {
	call,
	col,
	compileExpression,
	duckType,
	ExprError,
	functionCatalog,
	javaPatternToStrftime,
	lit,
	normalizeType,
} from "../lib/pbx-expressions";

const columns = {
	id: "integer",
	s: "string",
	n: "long",
	d: "double",
	b: "boolean",
	dt: "date",
	ts: "timestamp",
	arr: "array<long>",
	sarr: "array<string>",
	m: "map<string,long>",
	st: "struct<x:long,y:string>",
	grp: "string",
};

const fixture = `t(id, s, n, d, b, dt, ts, arr, sarr, m, st, grp) AS (VALUES
(1, 'Hello World', CAST(10 AS BIGINT), CAST(2.5 AS DOUBLE), true, DATE '2024-03-15', TIMESTAMP '2024-03-15 10:30:45', CAST([3,1,2,2] AS BIGINT[]), CAST(['a','b','a'] AS VARCHAR[]), MAP(['a','b'], [CAST(1 AS BIGINT), CAST(2 AS BIGINT)]), {'x': CAST(1 AS BIGINT), 'y': 'q'}, 'g1'),
(2, ' padded ', CAST(-3 AS BIGINT), CAST(-1.5 AS DOUBLE), false, DATE '2024-02-29', TIMESTAMP '2024-12-31 23:59:59', CAST([5] AS BIGINT[]), CAST([] AS VARCHAR[]), MAP(['c'], [CAST(3 AS BIGINT)]), {'x': CAST(2 AS BIGINT), 'y': 'r'}, 'g1'),
(3, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'g2'),
(4, 'abc123', CAST(7 AS BIGINT), CAST(0.0 AS DOUBLE), true, DATE '2023-01-31', TIMESTAMP '2023-01-31 00:00:00', CAST([] AS BIGINT[]), CAST(['z'] AS VARCHAR[]), MAP(['a'], [CAST(9 AS BIGINT)]), {'x': CAST(4 AS BIGINT), 'y': 's'}, 'g2'))`;

const fix = (value: unknown, type: string): unknown => {
	if (Array.isArray(value))
		return value.map((v) => fix(v, type.replace(/\[\]$/, "")));
	if (typeof value === "string" && /^(U?(BIG|HUGE|SMALL|TINY)?INT|DECIMAL)/.test(type))
		return Number(value);
	return value;
};

const round = (value: unknown): unknown => {
	if (typeof value === "number") return Math.round(value * 1e6) / 1e6;
	if (Array.isArray(value)) return value.map(round);
	return value;
};

type Opts = {
	row?: number;
	all?: boolean;
	where?: string;
	window?: Record<string, unknown>;
};

const covered = new Set<string>();

const mark = (expr: unknown) => {
	if (Array.isArray(expr)) return expr.forEach(mark);
	if (expr === null || typeof expr !== "object") return;
	const node = expr as { expressionId?: string; arguments?: unknown; branches?: unknown };
	if (node.expressionId) covered.add(node.expressionId);
	for (const value of Object.values(node)) mark(value);
};

const evaluate = async (expr: unknown, opts: Opts = {}) => {
	const compiled = compileExpression(expr, columns);
	const where = opts.where ?? (opts.all ? undefined : `id = ${opts.row ?? 1}`);
	const filter = where ? `WHERE ${where}` : "";
	const result = await duckdb(
		`WITH ${fixture} SELECT ${compiled.sql} AS v FROM t ${filter} ${opts.all ? "ORDER BY id" : ""}`,
	);
	const typed =
		compiled.kind === "generator"
			? undefined
			: await duckdb(
					`WITH ${fixture} SELECT typeof(${compiled.sql}) AS ty FROM t ${filter} LIMIT 1`,
				);
	mark(expr);
	const type = result.columns[0]?.type ?? "";
	return {
		compiled,
		rows: result.rows.map((r) => round(fix(r[0], type))),
		ty: typed?.rows[0]?.[0],
	};
};

const sameType = (declared: string, actual: string) => {
	if (declared === "null") return true;
	const duck = duckType(declared);
	if (declared.startsWith("decimal")) return actual.startsWith("DECIMAL");
	if (declared.startsWith("map")) return actual.startsWith("MAP");
	if (declared.startsWith("struct")) return actual.startsWith("STRUCT");
	if (declared.startsWith("array<struct") || declared.startsWith("array<map"))
		return actual.endsWith("[]");
	return duck === actual;
};

type Case = [string, unknown, unknown, Opts?];

const c = col;
const fx = (id: string, ...args: unknown[]) => call(id, args);

const dateLit = (v: string) => lit(v, "date");
const _tsLit = (v: string) => lit(v, "timestamp");

const run = (name: string, cases: Case[], defaults: Opts = {}) =>
	describe(name, () => {
		for (const [id, args, expected, own] of cases) {
			const opts = { ...defaults, ...own };
			test(`${id} ${JSON.stringify(args).slice(0, 70)}`, async () => {
				covered.add(id);
				const expr = Array.isArray(args) || typeof args === "object"
					? call(id, args, opts?.window as never)
					: call(id, [args], opts?.window as never);
				const { compiled, rows, ty } = await evaluate(expr, opts);
				const actual = opts?.all ? rows : rows[0];
				expect(actual).toEqual(round(expected));
				if (ty !== undefined)
					expect(sameType(compiled.type, String(ty))).toBe(true);
			});
		}
	});

describe("type helpers", () => {
	test("normalizeType handles aliases and generics", () => {
		expect(normalizeType("INT")).toBe("integer");
		expect(normalizeType("bigint")).toBe("long");
		expect(normalizeType("Array<Str>")).toBe("array<string>");
		expect(normalizeType("map<string, long>")).toBe("map<string,long>");
		expect(normalizeType("struct<a:int,b:array<double>>")).toBe(
			"struct<a:integer,b:array<double>>",
		);
		expect(normalizeType("decimal(10,2)")).toBe("decimal(10,2)");
		expect(() => normalizeType("nonsense")).toThrow(ExprError);
	});

	test("java date patterns convert to strftime", () => {
		expect(javaPatternToStrftime("yyyy-MM-dd HH:mm:ss")).toBe("%Y-%m-%d %H:%M:%S");
		expect(javaPatternToStrftime("d/M/yy 'at' h a")).toBe("%-d/%-m/%y at %-I %p");
		expect(() => javaPatternToStrftime("yyyy-QQ")).toThrow(ExprError);
	});
});

describe("catalog", () => {
	const catalog = functionCatalog();

	test("has about 200 or more functions with unique names", () => {
		const names = catalog.map((e) => e.name);
		expect(new Set(names).size).toBe(names.length);
		expect(names.length).toBeGreaterThanOrEqual(250);
	});

	test("lists every category the library claims", () => {
		const categories = new Set(catalog.map((e) => e.category));
		for (const wanted of [
			"string",
			"math",
			"comparison",
			"boolean",
			"null",
			"conditional",
			"datetime",
			"array",
			"struct and map",
			"regex",
			"casting",
			"hashing",
			"aggregate",
			"window",
		])
			expect(categories.has(wanted)).toBe(true);
	});

	test("entries describe their arguments and return type", () => {
		for (const entry of catalog) {
			expect(entry.returns.length).toBeGreaterThan(0);
			expect(["scalar", "aggregate", "window", "generator"]).toContain(entry.kind);
			const optionalSeen = entry.args.findIndex((a) => a.optional && !a.variadic);
			if (optionalSeen >= 0)
				for (const later of entry.args.slice(optionalSeen))
					expect(later.optional).toBe(true);
			if (entry.aliasOf)
				expect(catalog.some((e) => e.name === entry.aliasOf)).toBe(true);
		}
	});

	test("marks nondeterministic functions", () => {
		const nondeterministic = catalog
			.filter((e) => !e.deterministic)
			.map((e) => e.name)
			.sort();
		expect(nondeterministic).toEqual(["currentDate", "currentTimestamp", "random", "uuid"]);
	});

	test("catalog entries carry their argument shapes", () => {
		const entry = catalog.find((e) => e.name === "regexExtract");
		expect(entry?.args.map((a) => a.name)).toEqual(["value", "pattern", "group"]);
		expect(entry?.args[2]?.optional).toBe(true);
		expect(entry?.args[2]?.literal).toBe(true);
		expect(catalog.find((e) => e.name === "concat")?.args[0]?.variadic).toBe(true);
	});
});

run("string", [
	["concat", [c("s"), "!"], "Hello World!"],
	["concat", [c("s"), c("n")], "Hello World10"],
	["concat", [c("s"), "!"], null, { row: 3 }],
	["concatWs", ["-", c("s"), c("n")], "Hello World-10"],
	["concatWs", ["-", c("s"), c("n")], "", { row: 3 }],
	["length", [c("s")], 11],
	["length", [c("s")], null, { row: 3 }],
	["upper", [c("s")], "HELLO WORLD"],
	["lower", [c("s")], "hello world"],
	["upper", [c("s")], null, { row: 3 }],
	["initcap", ["hELLO wORLD"], "Hello World"],
	["trim", [c("s")], "padded", { row: 2 }],
	["trim", ["xxhixx", "x"], "hi"],
	["ltrim", [c("s")], "padded ", { row: 2 }],
	["rtrim", [c("s")], " padded", { row: 2 }],
	["lpad", ["7", 3, "0"], "007"],
	["rpad", ["7", 3, "0"], "700"],
	["substring", [c("s"), 1, 5], "Hello"],
	["substring", [c("s"), 7], "World"],
	["left", [c("s"), 5], "Hello"],
	["right", [c("s"), 5], "World"],
	["replace", [c("s"), "World", "There"], "Hello There"],
	["translate", ["abc", "ab", "xy"], "xyc"],
	["reverse", ["abc"], "cba"],
	["repeat", ["ab", 3], "ababab"],
	["ascii", ["A"], 65],
	["chr", [66], "B"],
	["startsWith", [c("s"), "Hello"], true],
	["endsWith", [c("s"), "World"], true],
	["contains", [c("s"), "lo W"], true],
	["contains", [c("s"), "lo W"], null, { row: 3 }],
	["position", [c("s"), "World"], 7],
	["like", [c("s"), "Hello%"], true],
	["ilike", [c("s"), "hello%"], true],
	["isEmpty", [""], true],
	["isBlank", ["   "], true],
	["normalizeWhitespace", ["  a   b  "], "a b"],
	["stripAccents", ["café"], "cafe"],
	["levenshtein", ["kitten", "sitting"], 3],
	["jaroWinkler", ["abc", "abc"], 1],
	["formatString", ["%d-%s", c("n"), c("s")], "10-Hello World"],
	["countOccurrences", ["banana", "a"], 3],
	["binaryToString", [fx("stringToBinary", "hi")], "hi"],
	["base64Encode", ["hi"], "aGk="],
	["base64Decode", ["aGk="], "hi"],
	["base64Decode", ["!!!"], null],
	["hexEncode", ["hi"], "6869"],
	["binaryToString", [fx("hexDecode", "6869")], "hi"],
	["urlEncode", ["a b&"], "a%20b%26"],
	["urlDecode", ["a%20b"], "a b"],
]);

run("regex", [
	["regexReplace", ["a1b22", "\\d+", "#"], "a#b#"],
	["regexReplaceFirst", ["a1b22", "\\d+", "#"], "a#b22"],
	["regexExtract", ["abc123", "([a-z]+)(\\d+)", 2], "123"],
	["regexExtract", ["abc123", "([a-z]+)(\\d+)"], "abc123"],
	["regexExtract", ["abc", "\\d+"], null],
	["regexExtract", [c("s"), "\\d+"], null, { row: 3 }],
	["regexExtractAll", ["a1b22", "\\d+"], ["1", "22"]],
	["regexMatch", ["abc", "abc"], true],
	["regexMatch", ["abc", "b"], false],
	["regexFind", ["abc", "b"], true],
	["regexCount", ["a1b22", "\\d+"], 2],
	["splitString", ["a,b,c", ","], ["a", "b", "c"]],
	["splitRegex", ["a1b2c", "\\d"], ["a", "b", "c"]],
	["splitPart", ["a,b,c", ",", 2], "b"],
]);

run("math", [
	["add", [c("n"), 5], 15],
	["add", [c("d"), 1], 3.5],
	["add", [c("n"), 5], null, { row: 3 }],
	["add", [2147483647, 1], 2147483648],
	["subtract", [c("n"), 3], 7],
	["multiply", [c("n"), c("n")], 100],
	["divide", [c("n"), 4], 2.5],
	["divide", [c("n"), 0], null],
	["divide", [c("n"), 4], null, { row: 3 }],
	["intDivide", [c("n"), 3], 3],
	["intDivide", [c("n"), 0], null],
	["mod", [c("n"), 3], 1],
	["mod", [c("n"), 0], null],
	["negate", [c("n")], -10],
	["abs", [c("n")], 3, { row: 2 }],
	["ceil", [c("d")], 3],
	["ceil", [c("n")], 10],
	["floor", [c("d")], 2],
	["floor", [c("d")], -2, { row: 2 }],
	["round", [c("d")], 3],
	["round", [Math.PI, 2], 3.14],
	["round", [c("n"), -1], 10],
	["roundHalfEven", [c("d")], 2],
	["truncate", [c("d")], 2],
	["truncate", [c("d")], -1, { row: 2 }],
	["sqrt", [16], 4],
	["cbrt", [27], 3],
	["power", [2, 10], 1024],
	["exp", [0], 1],
	["ln", [1], 0],
	["log10", [1000], 3],
	["log2", [8], 3],
	["log", [2, 8], 3],
	["sign", [c("n")], -1, { row: 2 }],
	["sin", [0], 0],
	["cos", [0], 1],
	["tan", [0], 0],
	["asin", [0], 0],
	["acos", [1], 0],
	["atan", [0], 0],
	["sinh", [0], 0],
	["cosh", [0], 1],
	["tanh", [0], 0],
	["degrees", [fx("pi")], 180],
	["radians", [180], Math.PI],
	["atan2", [0, 1], 0],
	["pi", [], Math.PI],
	["factorial", [5], 120],
	["gcd", [12, 18], 6],
	["lcm", [4, 6], 12],
	["greatest", [1, 5, 3], 5],
	["least", [1, 5, 3], 1],
	["clamp", [15, 0, 10], 10],
	["clamp", [-5, 0, 10], 0],
	["clamp", [5, 0, 10], 5],
	["isNaN", [lit("NaN", "double")], true],
	["isNaN", [c("d")], false],
	["isFinite", [c("d")], true],
	["bitAnd", [12, 10], 8],
	["bitOr", [12, 10], 14],
	["bitXor", [12, 10], 6],
	["bitNot", [5], -6],
	["shiftLeft", [1, 4], 16],
	["shiftRight", [16, 2], 4],
	["bitCount", [7], 3],
]);

describe("binary and map constructors", () => {
	for (const [id, expr, type] of [
		["stringToBinary", fx("stringToBinary", "hi"), "binary"],
		["hexDecode", fx("hexDecode", "6869"), "binary"],
		["createMap", fx("createMap", "a", 1, "b", 2), "map<string,integer>"],
	] as const)
		test(`${id} builds a ${type}`, async () => {
			covered.add(id);
			const { compiled } = await evaluate(fx("isNotNull", expr));
			expect(compileExpression(expr, columns).type).toBe(type);
			expect(compiled.type).toBe("boolean");
			const out = await evaluate(fx("isNotNull", expr));
			expect(out.rows[0]).toBe(true);
		});
});

describe("math nondeterministic", () => {
	test("random is a double between zero and one", async () => {
		covered.add("random");
		const { rows, compiled } = await evaluate(call("random"));
		expect(compiled.type).toBe("double");
		const v = rows[0] as number;
		expect(v).toBeGreaterThanOrEqual(0);
		expect(v).toBeLessThan(1);
	});
});

run("comparison", [
	["equals", [c("n"), 10], true],
	["equals", [c("n"), 10], null, { row: 3 }],
	["notEquals", [c("n"), 10], false],
	["greaterThan", [c("n"), 5], true],
	["greaterThanOrEquals", [c("n"), 10], true],
	["lessThan", [c("n"), 5], false],
	["lessThanOrEquals", [c("n"), 10], true],
	["greaterThan", [c("n"), c("d")], true],
	["eqNullSafe", [c("s"), null], true, { row: 3 }],
	["eqNullSafe", [c("s"), null], false],
	["between", [c("n"), 5, 15], true],
	["between", [c("n"), 5, 15], null, { row: 3 }],
	["isIn", [c("n"), 1, 10], true],
	["isNotIn", [c("n"), 1, 10], false],
	["isIn", [c("n"), 1, 10], null, { row: 3 }],
]);

run("boolean", [
	["and", [c("b"), true], true],
	["and", [c("b"), true], false, { row: 2 }],
	["and", [c("b"), false], false, { row: 3 }],
	["and", [c("b"), true], null, { row: 3 }],
	["or", [c("b"), true], true, { row: 3 }],
	["or", [c("b"), false], null, { row: 3 }],
	["or", [c("b"), false], false, { row: 2 }],
	["not", [c("b")], false],
	["not", [c("b")], null, { row: 3 }],
	["xor", [c("b"), true], false],
	["xor", [c("b"), true], null, { row: 3 }],
	["isTrue", [c("b")], false, { row: 3 }],
	["isFalse", [c("b")], true, { row: 2 }],
	["isFalse", [c("b")], false, { row: 3 }],
]);

run("null handling", [
	["coalesce", [c("s"), "x"], "x", { row: 3 }],
	["coalesce", [c("s"), "x"], "Hello World"],
	["coalesce", [c("n"), c("d"), 0], 0, { row: 3 }],
	["ifNull", [c("n"), -1], -1, { row: 3 }],
	["nullIf", [c("n"), 10], null],
	["nullIf", [c("n"), 10], -3, { row: 2 }],
	["nvl2", [c("s"), "yes", "no"], "yes"],
	["nvl2", [c("s"), "yes", "no"], "no", { row: 3 }],
	["isNull", [c("s")], true, { row: 3 }],
	["isNotNull", [c("s")], true],
	["isNullOrEmpty", [c("s")], true, { row: 3 }],
	["isNullOrEmpty", [c("s")], false],
	["isNullOrEmpty", [c("arr")], true, { row: 4 }],
	["nullIfEmpty", [""], null],
	["emptyIfNull", [c("s")], "", { row: 3 }],
	["nanToNull", [lit("NaN", "double")], null],
	["nanToNull", [c("d")], 2.5],
]);

run("conditional", [
	["if", [c("b"), "y", "n"], "y"],
	["if", [c("b"), "y", "n"], "n", { row: 2 }],
	["if", [c("b"), "y", "n"], "n", { row: 3 }],
	[
		"caseWhen",
		[fx("greaterThan", c("n"), 5), "big", fx("lessThan", c("n"), 0), "neg", "other"],
		["big", "neg", "other", "big"],
		{ all: true },
	],
	["caseWhen", [fx("greaterThan", c("n"), 50), "big"], null],
	["switch", [c("grp"), "g1", 1, "g2", 2, 0], [1, 1, 2, 2], { all: true }],
	["switch", [c("grp"), "g1", 1], [1, 1, null, null], { all: true }],
]);

describe("case node", () => {
	test("compiles a case tree with a common result type", async () => {
		const expr = {
			type: "case",
			branches: [
				{ when: fx("greaterThan", c("n"), 5), result: c("n") },
				{ when: fx("lessThan", c("n"), 0), result: c("d") },
			],
			else: 0,
		};
		const { compiled, rows } = await evaluate(expr, { all: true });
		expect(compiled.type).toBe("double");
		expect(rows).toEqual([10, -1.5, 0, 7]);
	});

	test("rejects non boolean conditions", () => {
		expect(() =>
			compileExpression({ type: "case", branches: [{ when: c("n"), result: 1 }] }, columns),
		).toThrow(ExprError);
	});
});

run("date and timestamp", [
	["toDate", ["2024-03-15"], "2024-03-15"],
	["toDate", ["15/03/2024", "dd/MM/yyyy"], "2024-03-15"],
	["toDate", ["garbage"], null],
	["toDate", [c("ts")], "2024-03-15"],
	["toDate", [c("s")], null, { row: 3 }],
	["toTimestamp", ["2024-03-15 10:30:45"], "2024-03-15 10:30:45"],
	["toTimestamp", ["15/03/2024 10:30", "dd/MM/yyyy HH:mm"], "2024-03-15 10:30:00"],
	["toTimestamp", ["nope", "yyyy-MM-dd"], null],
	["toTimestamp", [c("dt")], "2024-03-15 00:00:00"],
	["fromUnixTime", [0], "1970-01-01 00:00:00"],
	["unixTimestamp", [c("ts")], 1710498645],
	["epochMillis", [c("ts")], 1710498645000],
	["formatDate", [c("dt"), "yyyy/MM/dd"], "2024/03/15"],
	["formatDate", [c("ts"), "HH:mm:ss"], "10:30:45"],
	["year", [c("dt")], 2024],
	["month", [c("dt")], 3],
	["dayOfMonth", [c("dt")], 15],
	["dayOfWeek", [c("dt")], 5],
	["dayOfYear", [c("dt")], 75],
	["weekOfYear", [c("dt")], 11],
	["quarter", [c("dt")], 1],
	["year", [c("dt")], null, { row: 3 }],
	["hour", [c("ts")], 10],
	["minute", [c("ts")], 30],
	["second", [c("ts")], 45],
	["millisecond", [fx("toTimestamp", "2024-01-01 00:00:00.123")], 123],
	["datePart", ["quarter", c("dt")], 1],
	["dateAdd", [c("dt"), 10], "2024-03-25"],
	["dateSub", [c("dt"), 15], "2024-02-29"],
	["addDays", [c("dt"), 20], "2024-04-04"],
	["addWeeks", [c("dt"), 1], "2024-03-22"],
	["addMonths", [c("dt"), 1], "2023-02-28", { row: 4 }],
	["addYears", [c("dt"), 1], "2025-02-28", { row: 2 }],
	["addDays", [c("ts"), 1], "2024-03-16 10:30:45"],
	["addHours", [c("ts"), 2], "2024-03-15 12:30:45"],
	["addMinutes", [c("ts"), 30], "2024-03-15 11:00:45"],
	["addSeconds", [c("ts"), 15], "2024-03-15 10:31:00"],
	["datediff", [dateLit("2024-03-20"), c("dt")], 5],
	["datediff", [dateLit("2024-03-20"), c("dt")], null, { row: 3 }],
	["monthsBetween", [c("dt"), dateLit("2024-01-15")], 2],
	["timestampDiff", ["hour", c("ts"), fx("addHours", c("ts"), 5)], 5],
	["truncDate", [c("dt"), "month"], "2024-03-01"],
	["truncDate", [c("ts"), "hour"], "2024-03-15 10:00:00"],
	["lastDay", [c("dt")], "2024-03-31"],
	["makeDate", [2024, 2, 29], "2024-02-29"],
	["makeTimestamp", [2024, 3, 15, 10, 30, 45], "2024-03-15 10:30:45"],
	["dayName", [c("dt")], "Friday"],
	["monthName", [c("dt")], "March"],
	["isWeekend", [c("dt")], false],
	["isWeekend", [dateLit("2024-03-16")], true],
	["convertTimezone", [c("ts"), "UTC", "America/New_York"], "2024-03-15 06:30:45"],
]);

describe("date nondeterministic", () => {
	test("currentDate and currentTimestamp have the right shape", async () => {
		covered.add("currentDate");
		covered.add("currentTimestamp");
		const date = await evaluate(call("currentDate"));
		const stamp = await evaluate(call("currentTimestamp"));
		expect(date.compiled.type).toBe("date");
		expect(stamp.compiled.type).toBe("timestamp");
		expect(String(date.rows[0])).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(String(stamp.rows[0])).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
	});
});

run("array", [
	["array", [1, 2, 3], [1, 2, 3]],
	["array", [c("n"), c("d")], [10, 2.5]],
	["arrayLength", [c("arr")], 4],
	["arrayLength", [c("arr")], null, { row: 3 }],
	["arrayContains", [c("arr"), 2], true],
	["arrayContains", [c("arr"), 9], false],
	["arrayPosition", [c("arr"), 2], 3],
	["arrayPosition", [c("arr"), 9], 0],
	["arrayPosition", [c("arr"), 9], null, { row: 3 }],
	["arrayElementAt", [c("arr"), 1], 3],
	["arrayElementAt", [c("arr"), 9], null],
	["firstArrayElement", [c("arr")], 3],
	["lastArrayElement", [c("arr")], 2],
	["arraySlice", [c("arr"), 2, 3], [1, 2]],
	["arraySort", [c("arr")], [1, 2, 2, 3]],
	["arraySort", [c("arr"), true], [3, 2, 2, 1]],
	["arrayDistinct", [c("arr")], [3, 1, 2]],
	["arrayReverse", [c("arr")], [2, 2, 1, 3]],
	["arrayConcat", [c("arr"), fx("array", 9)], [3, 1, 2, 2, 9]],
	["arrayConcat", [c("arr"), fx("array", 9), fx("array", 8)], [3, 1, 2, 2, 9, 8]],
	["arrayAppend", [c("arr"), 9], [3, 1, 2, 2, 9]],
	["arrayPrepend", [c("arr"), 9], [9, 3, 1, 2, 2]],
	["arrayMax", [c("arr")], 3],
	["arrayMin", [c("arr")], 1],
	["arraySum", [c("arr")], 8],
	["arrayAvg", [c("arr")], 2],
	["arrayJoin", [c("sarr"), "-"], "a-b-a"],
	["arrayRemove", [c("arr"), 2], [3, 1]],
	["arrayCompact", [lit([1, null, 2])], [1, 2]],
	["arrayIntersect", [c("arr"), fx("array", 2, 3, 4)], [3, 2]],
	["arrayExcept", [c("arr"), fx("array", 2)], [3, 1]],
	["arrayUnion", [c("arr"), fx("array", 5, 3)], [3, 1, 2, 5]],
	["arraysOverlap", [c("arr"), fx("array", 9, 3)], true],
	["arraysOverlap", [c("arr"), fx("array", 9, 8)], false],
	["arrayHasAll", [c("arr"), fx("array", 1, 2)], true],
	["arrayFlatten", [fx("array", fx("array", 1, 2), fx("array", 3))], [1, 2, 3]],
	["arrayRange", [1, 4], [1, 2, 3, 4]],
	["arrayRepeat", ["x", 3], ["x", "x", "x"]],
	["arrayIsEmpty", [c("arr")], true, { row: 4 }],
	["explode", [c("arr")], [3, 1, 2, 2], { all: true, where: "id = 1" }],
	["explodeOuter", [c("arr")], [null, null], { all: true, where: "id IN (3, 4)" }],
	["explodeOuter", [c("arr")], [5], { all: true, where: "id = 2" }],
]);

run("struct, map and json", [
	["createStruct", ["a", 1, "b", "x"], '{"a":1,"b":"x"}'],
	["getStructField", [c("st"), "y"], "q"],
	["getStructField", [fx("createStruct", "a", 7), "a"], 7],
	["getStructField", [c("st"), "x"], null, { row: 3 }],
	["mapGet", [c("m"), "a"], 1],
	["mapGet", [c("m"), "zz"], null],
	["mapGet", [fx("createMap", "k", 5), "k"], 5],
	["mapKeys", [c("m")], ["a", "b"]],
	["mapValues", [c("m")], [1, 2]],
	["mapContainsKey", [c("m"), "a"], true],
	["mapContainsKey", [c("m"), "q"], false],
	["mapSize", [c("m")], 2],
	["arrayLength", [fx("mapEntries", c("m"))], 2],
	["mapSize", [fx("mapConcat", c("m"), fx("createMap", "z", lit(3, "long")))], 3],
	["mapGet", [fx("mapFromArrays", fx("array", "a", "b"), fx("array", 1, 2)), "b"], 2],
	["toJson", [c("st")], '{"x":1,"y":"q"}'],
	["jsonExtract", ['{"a":{"b":5}}', "$.a.b"], "5"],
	["isValidJson", ['{"a":1}'], true],
	["isValidJson", ["{"], false],
]);

run("casting", [
	["cast", [c("s"), "long"], null],
	["cast", ["42", "long"], 42],
	["cast", ["1.5", "integer"], 2],
	["cast", [c("n"), "string"], "10"],
	["cast", ["2024-03-15", "date"], "2024-03-15"],
	["cast", ["abc", "date"], null],
	["cast", [c("s"), "long"], null, { row: 3 }],
	["castStrict", [c("arr"), "array<string>"], ["3", "1", "2", "2"]],
	["castStrict", ["7", "long"], 7],
	["toByte", ["5"], 5],
	["toShort", ["300"], 300],
	["toInteger", ["12"], 12],
	["toInteger", ["x"], null],
	["toLong", ["5000000000"], 5000000000],
	["toFloat", ["1.5"], 1.5],
	["toDouble", ["2.5"], 2.5],
	["toBoolean", ["true"], true],
	["toBoolean", ["maybe"], null],
	["toString", [c("n")], "10"],
	["toDecimal", ["1.239", 5, 2], 1.24],
	["typeOf", [c("n")], "BIGINT"],
]);

run("hashing", [
	["md5", ["abc"], "900150983cd24fb0d6963f7d28e17f72"],
	["sha1", ["abc"], "a9993e364706816aba3e25717850c26c9cd0d89d"],
	["sha256", ["abc"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
	["md5", [c("s")], null, { row: 3 }],
	["equals", [fx("hash64", "abc"), fx("hash64", "abc")], true],
	["equals", [fx("hash64", "abc", 1), fx("hash64", "abc", 2)], false],
]);

describe("uuid", () => {
	test("returns a uuid string", async () => {
		covered.add("uuid");
		const { rows, compiled } = await evaluate(call("uuid"));
		expect(compiled.type).toBe("string");
		expect(String(rows[0])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
	});
});

run("aggregate", [
	["count", [c("n")], 3],
	["countAll", [], 4],
	["countDistinct", [c("grp")], 2],
	["countIf", [c("b")], 2],
	["sum", [c("n")], 14],
	["sum", [c("d")], 1],
	["sumDistinct", [c("n")], 14],
	["avg", [c("n")], 4.666667],
	["min", [c("n")], -3],
	["max", [c("s")], "abc123"],
	["first", [c("n")], 10, { where: "id = 1" }],
	["last", [c("n")], 7, { where: "id = 4" }],
	["anyValue", [c("n")], 10, { where: "id = 1" }],
	["collectList", [c("s")], ["Hello World", " padded ", "abc123"]],
	["collectSet", [c("grp")], ["g1"], { where: "id <= 2" }],
	["stddev", [c("n")], 6.806859],
	["stddevPop", [c("n")], 5.557777],
	["variance", [c("n")], 46.333333],
	["varPop", [c("n")], 30.888889],
	["median", [c("n")], 7],
	["mode", [c("b")], true],
	["approxCountDistinct", [c("grp")], 2],
	["boolAnd", [c("b")], false],
	["boolOr", [c("b")], true],
	["stringAgg", [c("grp"), ","], "g1,g1,g2,g2"],
	["product", [c("n")], -210],
	["corr", [c("n"), c("d")], 0.902715],
	["covarSamp", [c("n"), c("d")], 12.416667],
	["covarPop", [c("n"), c("d")], 8.277778],
	["percentile", [c("n"), 0.5], 7],
	["maxBy", [c("s"), c("n")], "Hello World"],
	["minBy", [c("s"), c("n")], " padded "],
], { where: "true" });

const byId = {
	orderBy: [{ expression: col("id") }],
};

const byNDesc = {
	orderBy: [{ expression: col("n"), direction: "desc", nulls: "last" }],
};

const full = { start: "unboundedPreceding", end: "unboundedFollowing" };

run("window", [
	["rowNumber", [], [1, 3, 4, 2], { all: true, window: byNDesc }],
	["rowNumber", [], [2, 1, 2, 1], {
		all: true,
		window: { partitionBy: [col("grp")], orderBy: [{ expression: col("n"), nulls: "last" }] },
	}],
	["rank", [], [1, 3, 4, 2], { all: true, window: byNDesc }],
	["denseRank", [], [1, 3, 4, 2], { all: true, window: byNDesc }],
	["percentRank", [], [0, 0.666667, 1, 0.333333], { all: true, window: byNDesc }],
	["cumeDist", [], [0.25, 0.75, 1, 0.5], { all: true, window: byNDesc }],
	["ntile", [2], [1, 2, 2, 1], { all: true, window: byNDesc }],
	["lag", [c("n")], [null, 10, -3, null], { all: true, window: byId }],
	["lag", [c("n"), 1, 0], [0, 10, -3, null], { all: true, window: byId }],
	["lead", [c("n")], [-3, null, 7, null], { all: true, window: byId }],
	["lead", [c("n"), 2], [null, 7, null, null], { all: true, window: byId }],
	["lead", [c("n"), 1, -1], [-3, null, 7, -1], { all: true, window: byId }],
	["firstValue", [c("n")], [10, 10, 10, 10], { all: true, window: { ...byId, frame: full } }],
	["lastValue", [c("n")], [7, 7, 7, 7], { all: true, window: { ...byId, frame: full } }],
	["nthValue", [c("n"), 2], [-3, -3, -3, -3], { all: true, window: { ...byId, frame: full } }],
	["runningSum", [c("n")], [10, 7, 7, 14], { all: true, window: byId }],
	["runningCount", [c("n")], [1, 2, 2, 3], { all: true, window: byId }],
	["runningAvg", [c("n")], [10, 3.5, 3.5, 4.666667], { all: true, window: byId }],
	["runningMin", [c("n")], [10, -3, -3, -3], { all: true, window: byId }],
	["runningMax", [c("n")], [10, 10, 10, 10], { all: true, window: byId }],
	["sum", [c("n")], [7, 7, 7, 7], { all: true, window: { partitionBy: [col("grp")] } }],
	["count", [c("n")], [2, 2, 1, 1], { all: true, window: { partitionBy: [col("grp")] } }],
	[
		"sum",
		[c("n")],
		[10, 7, -3, 7],
		{
			all: true,
			window: { ...byId, frame: { unit: "rows", start: { preceding: 1 }, end: "currentRow" } },
		},
	],
	["avg", [c("n")], [10, 3.5, 3.5, 4.666667], { all: true, window: byId }],
]);

describe("aliases", () => {
	const aliasCases: Case[] = [
		["concatenate", ["a", "b"], "ab"],
		["toLowerCase", ["AbC"], "abc"],
		["toUpperCase", ["AbC"], "ABC"],
		["stringReplace", ["aXb", "X", "-"], "a-b"],
		["dateDiff", [dateLit("2024-03-20"), c("dt")], 5],
		["getYear", [c("dt")], 2024],
		["getMonth", [c("dt")], 3],
		["getDayOfMonth", [c("dt")], 15],
		["getDayOfWeek", [c("dt")], 5],
		["getDayOfYear", [c("dt")], 75],
		["getHourOfDay", [c("ts")], 10],
		["joinArray", [c("sarr"), ","], "a,b,a"],
		["sliceArray", [c("arr"), 1, 2], [3, 1]],
		["stringToDate", ["2024-03-15"], "2024-03-15"],
		["stringToNumber", ["2.5"], 2.5],
		["stringToBoolean", ["false"], false],
		["numberToDate", [86400], "1970-01-02 00:00:00"],
		["stringContains", [c("s"), "World"], true],
		["regexpReplace", ["a1", "\\d", "#"], "a#"],
		["stringLength", ["abcd"], 4],
		["sha2", ["abc"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
	];
	for (const [id, args, expected] of aliasCases)
		test(`${id} behaves like its target`, async () => {
			covered.add(id);
			const { rows } = await evaluate(call(id, args));
			expect(rows[0]).toEqual(round(expected));
		});
});

describe("argument binding", () => {
	test("named arguments match positional ones", async () => {
		const named = await evaluate(call("substring", { value: "abcdef", start: 2, length: 3 }));
		const positional = await evaluate(call("substring", ["abcdef", 2, 3]));
		expect(named.compiled.sql).toBe(positional.compiled.sql);
		expect(named.rows[0]).toBe("bcd");
	});

	test("variadic named arguments take arrays", async () => {
		const out = await evaluate(call("coalesce", { values: [c("s"), "z"] }), { row: 3 });
		expect(out.rows[0]).toBe("z");
	});

	test("unknown named argument is rejected", () => {
		expect(() => compileExpression(call("upper", { nope: "a" }), columns)).toThrow(ExprError);
	});

	test("raw scalars are literals and column nodes resolve", async () => {
		const out = await evaluate(fx("concat", col("s"), 1));
		expect(out.rows[0]).toBe("Hello World1");
	});
});

describe("literals", () => {
	test("literal types are inferred", () => {
		expect(compileExpression(lit(1)).type).toBe("integer");
		expect(compileExpression(lit(5000000000)).type).toBe("long");
		expect(compileExpression(lit(1.5)).type).toBe("double");
		expect(compileExpression(lit("a")).type).toBe("string");
		expect(compileExpression(lit(true)).type).toBe("boolean");
		expect(compileExpression(lit(null)).type).toBe("null");
		expect(compileExpression(lit([1, 2])).type).toBe("array<integer>");
		expect(compileExpression(lit("2024-01-01", "date")).type).toBe("date");
	});

	test("typed null and decimal literals execute", async () => {
		const out = await evaluate(call("coalesce", [lit(null, "string"), "fallback"]));
		expect(out.rows[0]).toBe("fallback");
		expect(out.compiled.type).toBe("string");
	});

	test("quotes in literals and column names cannot break out", async () => {
		const out = await evaluate(call("concat", ["a'b", "; DROP TABLE t; --"]));
		expect(out.rows[0]).toBe("a'b; DROP TABLE t; --");
		const odd = compileExpression(col('we"ird'), { 'we"ird': "long" });
		expect(odd.sql).toBe('"we""ird"');
		expect(() => compileExpression(lit("a\0b"))).toThrow(ExprError);
	});

	test("columns accept the array form", () => {
		expect(compileExpression(col("a"), [{ name: "a", type: "BIGINT" }]).type).toBe("long");
	});
});

describe("null propagation", () => {
	const nullRow: [string, unknown][] = [
		["concat", [c("s"), "x"]],
		["upper", [c("s")]],
		["substring", [c("s"), 1, 2]],
		["regexReplace", [c("s"), "a", "b"]],
		["add", [c("n"), 1]],
		["multiply", [c("n"), c("d")]],
		["round", [c("d")]],
		["year", [c("dt")]],
		["addDays", [c("dt"), 1]],
		["formatDate", [c("ts"), "yyyy"]],
		["arrayLength", [c("arr")]],
		["arrayMax", [c("arr")]],
		["mapKeys", [c("m")]],
		["toJson", [c("st")]],
		["cast", [c("s"), "integer"]],
		["sha256", [c("s")]],
		["lessThan", [c("n"), 3]],
	];
	for (const [id, args] of nullRow)
		test(`${id} returns null on null input`, async () => {
			const { rows } = await evaluate(call(id, args as unknown[]), { row: 3 });
			expect(rows[0]).toBeNull();
		});
});

describe("cast failures", () => {
	test("strict cast raises a conversion error", async () => {
		await expect(evaluate(call("castStrict", ["abc", "long"]))).rejects.toThrow(/Conversion Error|Could not convert/i);
	});

	test("lenient casts return null for every malformed input", async () => {
		for (const [target, bad] of [
			["integer", "12x"],
			["long", ""],
			["double", "1.2.3"],
			["boolean", "perhaps"],
			["date", "2024-13-45"],
			["timestamp", "not a time"],
		] as const) {
			const { rows } = await evaluate(call("cast", [bad, target]));
			expect(rows[0]).toBeNull();
		}
	});

	test("integer overflow in a narrow cast is null", async () => {
		const { rows } = await evaluate(call("cast", ["99999999999", "integer"]));
		expect(rows[0]).toBeNull();
	});
});

describe("compile errors", () => {
	const bad = (expr: unknown) => expect(() => compileExpression(expr, columns)).toThrow(ExprError);

	test("unknown function, column and node type", () => {
		bad(call("noSuchFunction", []));
		bad(col("missing"));
		bad({ type: "wat" });
	});

	test("arity", () => {
		bad(call("upper", []));
		bad(call("upper", ["a", "b"]));
		bad(call("concat", []));
		bad(call("pi", [1]));
	});

	test("argument types", () => {
		bad(call("upper", [c("n")]));
		bad(call("add", [c("s"), 1]));
		bad(call("year", [c("n")]));
		bad(call("equals", [c("s"), c("n")]));
		bad(call("coalesce", [c("s"), c("n")]));
		bad(call("arrayLength", [c("s")]));
		bad(call("and", [c("n"), true]));
	});

	test("literal only arguments", () => {
		bad(call("regexExtract", ["a", "b", c("n")]));
		bad(call("formatDate", [c("dt"), c("s")]));
		bad(call("cast", [c("n"), c("s")]));
		bad(call("cast", [c("n"), "nonsense"]));
		bad(call("truncDate", [c("dt"), "fortnight"]));
		bad(call("datePart", ["nope", c("dt")]));
		bad(call("toDecimal", ["1", 99, 2]));
		bad(call("percentile", [c("n"), 2]));
		bad(call("getStructField", [c("st"), "missing"]));
		bad(call("createStruct", ["a"]));
		bad(call("createStruct", [c("s"), 1]));
		bad(call("createMap", ["a"]));
		bad(call("cast", [c("arr"), "string"]));
	});

	test("window rules", () => {
		bad(call("rowNumber", []));
		bad(call("rowNumber", [], { orderBy: [] }));
		bad(call("lag", [c("n")], {}));
		bad(call("runningSum", [c("n")], {}));
		bad(call("upper", [c("s")], byId as never));
		bad(call("ntile", [0], byId as never));
		bad(call("lag", [c("n"), -1], byId as never));
		bad(call("nthValue", [c("n"), 0], byId as never));
		bad(call("sum", [c("n")], { orderBy: [], frame: { start: { preceding: -1 } } } as never));
	});

	test("aggregates and windows cannot nest in scalar arguments", () => {
		bad(call("upper", [call("max", [c("s")])]));
		bad(call("add", [call("rowNumber", [], byId as never), 1]));
	});
});

describe("result shape", () => {
	test("returns kind and type", () => {
		expect(compileExpression(call("upper", [c("s")]), columns)).toEqual({
			sql: "upper(\"s\")",
			type: "string",
			kind: "scalar",
		});
		expect(compileExpression(call("sum", [c("n")]), columns).kind).toBe("aggregate");
		expect(compileExpression(call("rowNumber", [], byId as never), columns).kind).toBe("window");
		expect(compileExpression(call("explode", [c("arr")]), columns).kind).toBe("generator");
		expect(compileExpression(call("explode", [c("arr")]), columns).type).toBe("long");
	});

	test("numeric widening and common types", () => {
		expect(compileExpression(call("add", [c("n"), c("n")]), columns).type).toBe("long");
		expect(compileExpression(call("add", [1, 2]), columns).type).toBe("long");
		expect(compileExpression(call("add", [c("n"), c("d")]), columns).type).toBe("double");
		expect(compileExpression(call("coalesce", [c("n"), 1.5]), columns).type).toBe("double");
		expect(compileExpression(call("coalesce", [c("dt"), c("ts")]), columns).type).toBe("timestamp");
		expect(compileExpression(call("array", [1, 2.5]), columns).type).toBe("array<double>");
		expect(compileExpression(call("createStruct", ["a", 1]), columns).type).toBe("struct<a:integer>");
		expect(compileExpression(call("mapKeys", [c("m")]), columns).type).toBe("array<string>");
		expect(compileExpression(call("cast", [c("n"), "array<string>"]), columns).type).toBe("array<string>");
	});
});

describe("coverage", () => {
	test("every catalog function is exercised against duckdb", () => {
		const missing = functionCatalog()
			.map((e) => e.name)
			.filter((name) => !covered.has(name));
		expect(missing).toEqual([]);
	});
});
