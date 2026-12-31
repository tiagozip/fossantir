import { expect, test } from "bun:test";
import { compileSpark } from "../lib/spark-sql-compat";
import { extraSeedFiles, registerExtraSeed } from "../lib/seed-extra";
import { byRid, restoreMissingFiles, schemaOf, txnsOf } from "../lib/store";
import { executeSqlQuery } from "../services/foundry-sql-server";

registerExtraSeed();
restoreMissingFiles(extraSeedFiles());

const rows = async (sql: string) => (await executeSqlQuery(sql)).rows;
const suffix = crypto.randomUUID().slice(0, 8);

test("compileSpark parses create table as and insert statements", () => {
	expect(compileSpark("CREATE TABLE `a b` USING parquet AS SELECT nvl(x, 1) FROM t")).toEqual({
		kind: "write",
		mode: "create",
		target: "a b",
		columns: undefined,
		sql: "SELECT coalesce(x, 1) FROM t",
	});
	expect(compileSpark("INSERT INTO TABLE out (b, a) VALUES (1, 2)")).toMatchObject({
		mode: "append",
		target: "out",
		columns: ["b", "a"],
	});
	expect(compileSpark("insert overwrite out select * from t")).toMatchObject({ mode: "overwrite" });
	expect(compileSpark("CREATE TABLE IF NOT EXISTS o AS SELECT 1")).toMatchObject({ mode: "ignore" });
	expect(
		compileSpark("CREATE TEMP VIEW v AS SELECT 1 AS x; CREATE OR REPLACE TABLE o AS SELECT * FROM v"),
	).toMatchObject({ mode: "replace", sql: "WITH v AS (SELECT 1 AS x) SELECT * FROM v" });
});

test("create table as select builds a dataset with a snapshot and a typed schema", async () => {
	const name = `sql_out_${suffix}`;
	const created = await executeSqlQuery(
		`CREATE TABLE \`${name}\` AS SELECT origin, count(*) AS n, max(date) AS last FROM flights GROUP BY origin`,
	);
	expect(created.rows).toEqual([[3, 3]]);
	const rid = (created as { datasetRid?: string }).datasetRid as string;
	expect(byRid(rid)?.name).toBe(name);
	expect(txnsOf(rid).map((t) => t.type)).toEqual(["SNAPSHOT"]);
	expect(schemaOf(rid)?.fields.map((f) => [f.name, f.type])).toEqual([
		["origin", "STRING"],
		["n", "LONG"],
		["last", "DATE"],
	]);
	expect(await rows(`SELECT origin, n FROM \`${name}\` ORDER BY origin`)).toEqual([
		["BOS", 1],
		["JFK", 1],
		["SFO", 1],
	]);
	await expect(executeSqlQuery(`CREATE TABLE \`${name}\` AS SELECT 1`)).rejects.toThrow(
		"already exists",
	);
	expect((await executeSqlQuery(`CREATE TABLE IF NOT EXISTS \`${name}\` AS SELECT 1`)).rows).toEqual([
		[0, 0],
	]);
});

test("insert into appends a transaction and insert overwrite replaces the view", async () => {
	const name = `sql_ins_${suffix}`;
	const { datasetRid } = (await executeSqlQuery(
		`CREATE TABLE ${name} AS SELECT 1 AS id, 'a' AS label`,
	)) as { datasetRid?: string };
	await executeSqlQuery(`INSERT INTO ${name} VALUES (2, 'b'), (3, 'c')`);
	await executeSqlQuery(`INSERT INTO TABLE ${name} (label, id) SELECT 'd', 4`);
	await executeSqlQuery(`INSERT INTO ${name} (id) VALUES (5)`);
	expect(txnsOf(datasetRid as string).map((t) => t.type)).toEqual([
		"SNAPSHOT",
		"APPEND",
		"APPEND",
		"APPEND",
	]);
	expect(await rows(`SELECT id, label FROM ${name} ORDER BY id`)).toEqual([
		[1, "a"],
		[2, "b"],
		[3, "c"],
		[4, "d"],
		[5, null],
	]);
	await expect(executeSqlQuery(`INSERT INTO ${name} VALUES (1)`)).rejects.toThrow(
		"expects 2 columns",
	);
	await executeSqlQuery(`INSERT OVERWRITE ${name} SELECT id * 10, label FROM ${name} WHERE id < 3`);
	expect(await rows(`SELECT id, label FROM ${name} ORDER BY id`)).toEqual([
		[10, "a"],
		[20, "b"],
	]);
	await executeSqlQuery(`DELETE FROM ${name} WHERE id = 10`);
	expect(await rows(`SELECT id, label FROM ${name} ORDER BY id`)).toEqual([[20, "b"]]);
	expect(txnsOf(datasetRid as string).at(-1)?.type).toBe("SNAPSHOT");
	await executeSqlQuery(`DELETE FROM ${name}`);
	expect(await rows(`SELECT id FROM ${name}`)).toEqual([]);
	await expect(executeSqlQuery("INSERT INTO no_such_table_x VALUES (1)")).rejects.toThrow(
		"unknown dataset",
	);
});
