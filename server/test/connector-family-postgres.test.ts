import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { createConnector, getKind, sync } from "../lib/connectors";
import { familyKind, resetState } from "../lib/family/core";
import "../lib/family/pg";
import { previewRows } from "../lib/dataset-rows";
import { schemaOf } from "../lib/store";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const pgUrl = process.env.FOSSANTIR_PG ?? "";
const admin = new SQL(pgUrl, { max: 1 });
const schema = "family_pg_test";

beforeAll(async () => {
	await admin.unsafe(`drop schema if exists ${schema} cascade`);
	await admin.unsafe(`create schema ${schema}`);
	await admin.unsafe(
		`create table ${schema}.orders (id bigint primary key, name text not null, total numeric(10,2), shipped boolean, placed timestamp)`,
	);
	await admin.unsafe(
		`insert into ${schema}.orders values (1, 'first', 12.50, true, '2026-01-01 10:00:00'), (2, 'second', 20, false, '2026-01-02 10:00:00')`,
	);
	await admin.unsafe(`create view ${schema}.big_orders as select * from ${schema}.orders where total > 15`);
	process.env.FAMILY_PG_URL = pgUrl;
});

afterAll(async () => {
	await admin.unsafe(`drop schema if exists ${schema} cascade`);
	await admin.close();
});

const config = (extra: Record<string, unknown> = {}) => ({
	connectionString: "env:FAMILY_PG_URL",
	...extra,
});

const kind = () => {
	const k = familyKind("postgres");
	if (!k) throw new Error("postgres family kind missing");
	return k;
};

test("postgres family kind tests the connection and lists tables with columns", async () => {
	const url = pgUrl;
	expect(await kind().test({ connectionString: url })).toBe("connected");
	const tables = await kind().explore({ connectionString: url }, schema);
	expect(tables.map((t) => [t.path, t.kind])).toEqual([
		[`${schema}.big_orders`, "view"],
		[`${schema}.orders`, "table"],
	]);
	const columns = await kind().infer(
		{ connectionString: url },
		{ table: `${schema}.orders` },
	);
	expect(columns.map((c) => [c.name, c.type, c.nullable])).toEqual([
		["id", "LONG", false],
		["name", "STRING", false],
		["total", "DOUBLE", true],
		["shipped", "BOOLEAN", true],
		["placed", "TIMESTAMP", true],
	]);
});

test("postgres full sync writes native column types", async () => {
	const connector = createConnector({
		name: "pg orders",
		kind: "postgres",
		config: config({ table: `${schema}.orders` }),
	});
	if (!connector) throw new Error("connector missing");
	const result = await sync(connector);
	expect(result.rowCount).toBe(2);
	expect(
		schemaOf(result.datasetRid)?.fields.map((f) => [f.name, f.type]),
	).toEqual([
		["id", "LONG"],
		["name", "STRING"],
		["total", "DOUBLE"],
		["shipped", "BOOLEAN"],
		["placed", "TIMESTAMP"],
	]);
	const preview = await previewRows(result.datasetRid, 10);
	expect(preview.rows.map((r) => r[1])).toEqual(["first", "second"]);
});

test("postgres custom query is a single select", async () => {
	await expect(
		kind().read(
			{ connectionString: pgUrl, query: "select 1; drop table x" },
			{ limit: 10, cursor: null, incremental: false },
		),
	).rejects.toThrow("single statement");
	await expect(
		kind().read(
			{ connectionString: pgUrl, query: "delete from x" },
			{ limit: 10, cursor: null, incremental: false },
		),
	).rejects.toThrow("select statement");
	const out = await kind().read(
		{ connectionString: pgUrl, query: `select name from ${schema}.orders order by id` },
		{ limit: 1, cursor: null, incremental: false },
	);
	expect(out.rows).toEqual([{ name: "first" }]);
});

test("postgres incremental sync only reads rows past the cursor", async () => {
	const cfg = { connectionString: pgUrl, table: `${schema}.orders`, incrementalColumn: "id" };
	await resetState(kind(), cfg);
	const connector = createConnector({
		name: "pg incremental",
		kind: "postgres",
		config: config({ table: `${schema}.orders`, incrementalColumn: "id" }),
	});
	if (!connector) throw new Error("connector missing");
	await resetState(kind(), cfg);
	expect((await sync(connector)).rowCount).toBe(2);
	expect((await sync(connector)).rowCount).toBe(2);
	await admin.unsafe(
		`insert into ${schema}.orders values (3, 'third', 5, true, '2026-01-03 10:00:00')`,
	);
	expect((await sync(connector)).rowCount).toBe(3);
	await resetState(kind(), cfg);
	expect(getKind("postgres")?.capabilities).toContain("incremental");
});

test("postgres rejects unknown tables and bad incremental columns", async () => {
	await expect(
		kind().read(
			{ connectionString: pgUrl, table: "nope" },
			{ limit: 10, cursor: null, incremental: false },
		),
	).rejects.toThrow("table not found");
	await expect(
		kind().read(
			{
				connectionString: pgUrl,
				table: `${schema}.orders`,
				incrementalColumn: "missing",
			},
			{ limit: 10, cursor: null, incremental: true },
		),
	).rejects.toThrow("incremental column not found");
});
