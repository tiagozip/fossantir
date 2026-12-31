import { expect, test } from "bun:test";
import { extraSeedFiles, registerExtraSeed } from "../lib/seed-extra";
import { compileSpark } from "../lib/spark-sql-compat";
import { restoreMissingFiles } from "../lib/store";
import { executeSqlQuery } from "../services/foundry-sql-server";

registerExtraSeed();
restoreMissingFiles(extraSeedFiles());

const rows = async (sql: string) => (await executeSqlQuery(sql)).rows;

const cases: [string, string, unknown[][]][] = [
	[
		"backtick table and column",
		"SELECT `origin` FROM `flights` ORDER BY `flight_id`",
		[["JFK"], ["SFO"], ["BOS"]],
	],
	[
		"backtick rid",
		"SELECT count(*) FROM `ri.foundry.main.dataset.flights`",
		[[3]],
	],
	["nvl", "SELECT nvl(NULL, 'x'), nvl('a', 'x')", [["x", "a"]]],
	["ifnull", "SELECT ifnull(NULL, 7)", [[7]]],
	["nvl2", "SELECT nvl2(NULL, 'a', 'b'), nvl2(1, 'a', 'b')", [["b", "a"]]],
	["size", "SELECT size(array(1, 2, 3))", [[3]]],
	[
		"array_contains",
		"SELECT array_contains(array(1, 2, 3), 2), array_contains(array(1, 2, 3), 9)",
		[[true, false]],
	],
	[
		"collect_list skips nulls",
		"SELECT collect_list(x) FROM VALUES (1), (NULL), (3) AS t(x)",
		[[[1, 3]]],
	],
	["collect_set", "SELECT size(collect_set(origin)) FROM flights", [[3]]],
	[
		"collect_list over group",
		"SELECT size(collect_list(origin)) AS n FROM flights GROUP BY dest HAVING dest = 'LAX'",
		[[1]],
	],
	[
		"date_format pattern",
		"SELECT date_format(date, 'yyyy-MM-dd') FROM flights ORDER BY flight_id LIMIT 1",
		[["2026-10-25"]],
	],
	[
		"date_format month name",
		"SELECT date_format(date '2026-03-05', 'MMM d, yyyy')",
		[["Mar 5, 2026"]],
	],
	[
		"date_format quoted literal",
		"SELECT date_format(date '2026-03-05', 'yyyy''Q''MM')",
		[["2026Q03"]],
	],
	["to_date", "SELECT to_date('2026-02-03')", [["2026-02-03"]]],
	[
		"to_date with pattern",
		"SELECT to_date('03/02/2026', 'dd/MM/yyyy')",
		[["2026-02-03"]],
	],
	[
		"to_timestamp with pattern",
		"SELECT date_format(to_timestamp('2026-02-03 04:05:06', 'yyyy-MM-dd HH:mm:ss'), 'HH:mm')",
		[["04:05"]],
	],
	[
		"datediff argument order",
		"SELECT datediff('2026-03-10', '2026-03-01')",
		[[9]],
	],
	[
		"datediff negative",
		"SELECT datediff('2026-03-01', '2026-03-10')",
		[[-9]],
	],
	[
		"date_add and date_sub",
		"SELECT date_format(date_add('2026-03-01', 10), 'yyyy-MM-dd'), date_format(date_sub('2026-03-01', 1), 'yyyy-MM-dd')",
		[["2026-03-11", "2026-02-28"]],
	],
	["explode in select", "SELECT explode(array(10, 20))", [[10], [20]]],
	[
		"lateral view explode",
		"SELECT f.origin, e.x FROM flights f LATERAL VIEW explode(array(1, 2)) e AS x WHERE f.flight_id = 1 ORDER BY e.x",
		[
			["JFK", 1],
			["JFK", 2],
		],
	],
	[
		"lateral view explode without AS",
		"SELECT count(*) FROM flights f LATERAL VIEW explode(array(1, 2, 3)) e",
		[[9]],
	],
	[
		"lateral view outer",
		"SELECT f.flight_id, e.x FROM flights f LATERAL VIEW OUTER explode(CAST(NULL AS ARRAY<INT>)) e AS x ORDER BY f.flight_id",
		[
			[1, null],
			[2, null],
			[3, null],
		],
	],
	[
		"lateral view posexplode",
		"SELECT p.pos, p.val FROM (SELECT 1) s LATERAL VIEW posexplode(array('a', 'b')) p AS pos, val ORDER BY p.pos",
		[
			[0, "a"],
			[1, "b"],
		],
	],
	[
		"concat_ws",
		"SELECT concat_ws('-', origin, dest) FROM flights WHERE flight_id = 2",
		[["SFO-ORD"]],
	],
	[
		"regexp_extract with group",
		"SELECT regexp_extract('abc-123', '([a-z]+)-(\\\\d+)', 2)",
		[["123"]],
	],
	[
		"regexp_extract default group",
		"SELECT regexp_extract('abc-123', '([a-z]+)-')",
		[["abc"]],
	],
	[
		"regexp_replace is global",
		"SELECT regexp_replace('a1b22c', '\\\\d+', '#')",
		[["a#b#c"]],
	],
	[
		"regexp_replace group reference",
		"SELECT regexp_replace('ab', '(a)(b)', '$2$1')",
		[["ba"]],
	],
	["split", "SELECT split('a,b,c', ',')[2]", [["b"]]],
	[
		"substring_index positive",
		"SELECT substring_index('a.b.c.d', '.', 2)",
		[["a.b"]],
	],
	[
		"substring_index negative",
		"SELECT substring_index('a.b.c.d', '.', -2)",
		[["c.d"]],
	],
	[
		"percentile_approx",
		"SELECT percentile_approx(delay_min, 0.5) FROM flights",
		[[12]],
	],
	[
		"cast as string",
		"SELECT CAST(flight_id AS STRING) FROM flights WHERE flight_id = 1",
		[["1"]],
	],
	[
		"cast as long and double",
		"SELECT CAST('12' AS LONG), CAST('1.5' AS DOUBLE)",
		[[12, 1.5]],
	],
	["cast failure is null", "SELECT CAST('abc' AS INT)", [[null]]],
	[
		"cast to array type",
		"SELECT CAST(array(1, 2) AS ARRAY<STRING>)",
		[[["1", "2"]]],
	],
	["double colon cast", "SELECT '5'::long + 1", [[6]]],
	[
		"null safe equality",
		"SELECT NULL <=> NULL, 1 <=> NULL",
		[[true, false]],
	],
	[
		"limit all",
		"SELECT flight_id FROM flights ORDER BY flight_id LIMIT ALL",
		[[1], [2], [3]],
	],
	[
		"sort by",
		"SELECT flight_id FROM flights SORT BY flight_id DESC",
		[[3], [2], [1]],
	],
	[
		"trailing semicolon and limit",
		"SELECT flight_id FROM flights ORDER BY flight_id LIMIT 2;",
		[[1], [2]],
	],
	[
		"temporary view",
		"CREATE TEMPORARY VIEW late AS SELECT * FROM `flights` WHERE delay_min > 10; SELECT count(*) FROM late",
		[[2]],
	],
	[
		"temporary view with column list and cte",
		"CREATE OR REPLACE TEMP VIEW v (a, b) AS SELECT flight_id, origin FROM flights; WITH w AS (SELECT a FROM v WHERE a > 1) SELECT count(*) FROM w",
		[[2]],
	],
	[
		"chained temporary views",
		"CREATE TEMPORARY VIEW a AS SELECT flight_id FROM flights; CREATE TEMPORARY VIEW b AS SELECT flight_id * 2 AS d FROM a; SELECT sum(d) FROM b",
		[[12]],
	],
	["numeric literal suffixes", "SELECT 10L + 5, 1.5D", [[15, 1.5]]],
	["isnull", "SELECT isnull(NULL), isnotnull(NULL)", [[true, false]]],
	["div operator", "SELECT 7 div 2", [[3]]],
];

for (const [name, sql, expected] of cases)
	test(
		`spark: ${name}`,
		async () => {
			expect(await rows(sql)).toEqual(expected);
		},
		20_000,
	);

test("spark: ANALYZE TABLE is a no-op", async () => {
	const result = await executeSqlQuery(
		"ANALYZE TABLE flights COMPUTE STATISTICS FOR COLUMNS origin",
	);
	expect(result.rows).toEqual([]);
	expect(result.inputs).toEqual(["ri.foundry.main.dataset.flights"]);
});

test("spark: SHOW COLUMNS lists the schema", async () => {
	expect(await rows("SHOW COLUMNS IN flights")).toEqual([
		["flight_id"],
		["origin"],
		["dest"],
		["delay_min"],
		["date"],
	]);
});

test("spark: SHOW PARTITIONS is an empty result", async () => {
	const result = await executeSqlQuery("SHOW PARTITIONS flights");
	expect(result.rows).toEqual([]);
	expect(result.columns.map((c) => c.name)).toEqual(["partition"]);
});

test("spark: DESCRIBE with backticks and SHOW TABLES still work", async () => {
	expect((await rows("DESCRIBE `flights`")).length).toBe(5);
	expect((await rows("SHOW TABLES")).some((row) => row[1] === "flights")).toBe(
		true,
	);
});

test("literals with backticks and keywords are not rewritten", async () => {
	expect(await rows("SELECT 'a `b` nvl(x) LATERAL VIEW explode(y)'")).toEqual([
		["a `b` nvl(x) LATERAL VIEW explode(y)"],
	]);
	expect(
		await rows("SELECT 'cast(x as string) datediff(a, b) LIMIT ALL;'"),
	).toEqual([["cast(x as string) datediff(a, b) LIMIT ALL;"]]);
	expect(await rows("SELECT 'it''s' -- nvl(a, b) `c`")).toEqual([["it's"]]);
	expect(await rows("SELECT /* size(x) */ 1")).toEqual([[1]]);
});

test("compileSpark leaves string text byte for byte and drops a trailing comment", () => {
	expect(compileSpark("SELECT nvl(a, 'nvl(`x`)') FROM t -- `keep`")).toEqual({
		kind: "query",
		sql: "SELECT coalesce(a, 'nvl(`x`)') FROM t",
	});
});

test("compileSpark rewrites backtick identifiers to double quotes", () => {
	expect(compileSpark("SELECT `a``b` FROM `t`")).toEqual({
		kind: "query",
		sql: 'SELECT "a`b" FROM "t"',
	});
});

const extra: [string, unknown[][]][] = [
	["SELECT 'abc' RLIKE 'b', 'abc' NOT RLIKE 'b', 'abc' REGEXP '^z'", [[true, false, false]]],
	["SELECT rlike('a1', '\\\\d'), regexp_like('ab', 'x')", [[true, false]]],
	["SELECT element_at(array(10, 20, 30), 2), element_at(array(10, 20, 30), -1)", [[20, 30]]],
	["SELECT element_at(map('k', 5), 'k')", [[5]]],
	["SELECT named_struct('a', 1, 'b', 'x').b", [["x"]]],
	["SELECT struct(origin).origin FROM flights WHERE flight_id = 1", [["JFK"]]],
	["SELECT from_unixtime(0, 'yyyy-MM-dd'), from_unixtime(86400)", [["1970-01-01", "1970-01-02 00:00:00"]]],
	["SELECT unix_timestamp('1970-01-02 00:00:00'), unix_timestamp('02/01/1970', 'dd/MM/yyyy')", [[86400, 86400]]],
	["SELECT CAST(add_months('2024-01-31', 1) AS STRING)", [["2024-02-29"]]],
	["SELECT dayofweek('2024-06-02'), weekofyear('2024-01-08')", [[1, 2]]],
	["SELECT CAST(trunc('2024-05-17', 'MM') AS STRING), CAST(trunc('2024-05-17', 'year') AS STRING), trunc('2024-05-17', 'bogus')", [["2024-05-01", "2024-01-01", null]]],
	["SELECT locate('c', 'abc'), get_json_object('{\"a\":{\"b\":7}}', '$.a.b')", [[3, "7"]]],
	["SELECT nanvl(CAST('NaN' AS DOUBLE), 1.5)", [[1.5]]],
	["SELECT array_position(array(4, 5), 5), array_position(array(4, 5), 9)", [[2, 0]]],
	["SELECT array_sort(array_union(array(1, 2), array(2, 3))), array_intersect(array(1, 2), array(2, 3)), array_except(array(1, 2, 2), array(1))", [[[1, 2, 3], [2], [2]]]],
	["SELECT array_max(array(3, 9, 1)), array_min(array(3, 9, 1)), initcap('hello wORLD')", [[9, 1, "Hello World"]]],
];

for (const [sql, expected] of extra)
	test(`spark extra: ${sql}`, async () => {
		const result = (await rows(sql)).map((row) =>
			row.map((v) => (typeof v === "bigint" ? Number(v) : v)),
		);
		expect(result).toEqual(expected);
	});

test("non-select statements are still rejected", async () => {
	await expect(executeSqlQuery("DROP TABLE flights")).rejects.toThrow(
		"only read-only queries are supported",
	);
	await expect(executeSqlQuery("UPDATE flights SET origin = null")).rejects.toThrow(
		"only read-only queries are supported",
	);
});
