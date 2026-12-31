import { Database } from "bun:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { familyContract } from "./family-contract";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
await import("../lib/family/kinds");
const { familyKind, resolveConfig } = await import("../lib/family/core");
const { mapOracleType } = await import("../lib/family/oracle");

const kind = () => {
	const k = familyKind("oracle");
	if (!k) throw new Error("missing oracle");
	return k;
};

const oracleDb = () => {
	const db = new Database(":memory:");
	db.run(`attach database ':memory:' as "SHOP"`);
	db.run(`create table "SHOP"."ORDERS" (ID integer primary key, NAME text not null, TOTAL real, QTY integer)`);
	db.run(
		`insert into "SHOP"."ORDERS" values (1, 'first', 12.5, 3), (2, 'second', 20, null), (3, 'third', 7.25, 1), (4, 'fourth', 1, 9), (5, 'fifth', 2.5, 2)`,
	);
	db.run("create table dual (dummy text)");
	db.run("insert into dual values ('X')");
	db.run("create table all_users (username text, oracle_maintained text)");
	db.run("insert into all_users values ('SHOP', 'N'), ('SYS', 'Y')");
	db.run("create table all_objects (owner text, object_name text, object_type text)");
	db.run("insert into all_objects values ('SHOP', 'ORDERS', 'TABLE'), ('SHOP', 'ORDERS_PK', 'INDEX')");
	db.run(
		"create table all_tab_columns (owner text, table_name text, column_name text, data_type text, data_scale integer, nullable text, column_id integer)",
	);
	db.run(
		"insert into all_tab_columns values ('SHOP', 'ORDERS', 'ID', 'NUMBER', 0, 'N', 1), ('SHOP', 'ORDERS', 'NAME', 'VARCHAR2', null, 'N', 2), ('SHOP', 'ORDERS', 'TOTAL', 'NUMBER', null, 'Y', 3), ('SHOP', 'ORDERS', 'QTY', 'NUMBER', 0, 'Y', 4)",
	);
	return db;
};

const fakeOrds = (db: Database, maxRows: number) => {
	const statements: string[] = [];
	const auth = `Basic ${Buffer.from("shop:tiger").toString("base64")}`;
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			if (req.method !== "POST" || url.pathname !== "/ords/shop/_/sql")
				return new Response("not found", { status: 404 });
			if (req.headers.get("authorization") !== auth)
				return new Response("unauthorized", { status: 401 });
			const body = (await req.json()) as { statementText: string; offset: number; limit: number };
			statements.push(body.statementText);
			const sql = body.statementText.replace(/ fetch first (\d+) rows only$/i, " limit $1");
			if (/\blimit\b/i.test(body.statementText) || /\bas q\b/i.test(body.statementText))
				return Response.json({
					items: [{ statementText: body.statementText, errorCode: 933, errorMessage: "ORA-00933: SQL command not properly ended" }],
				});
			try {
				const query = db.query(sql);
				const all = query.all() as Array<Record<string, unknown>>;
				const names = query.columnNames;
				const take = Math.min(body.limit, maxRows);
				const slice = all.slice(body.offset, body.offset + take);
				return Response.json({
					items: [
						{
							statementId: 1,
							statementType: "query",
							resultSet: {
								metadata: names.map((n) => ({ columnName: n.toUpperCase(), jsonColumnName: n.toLowerCase(), columnTypeName: "VARCHAR2" })),
								items: slice.map((r) => Object.fromEntries(names.map((n) => [n.toLowerCase(), r[n]]))),
								hasMore: body.offset + take < all.length,
								limit: take,
								offset: body.offset,
								count: slice.length,
							},
						},
					],
				});
			} catch (e) {
				return Response.json({ items: [{ errorCode: 942, errorMessage: `ORA-00942: ${(e as Error).message}` }] });
			}
		},
	});
	return { url: `http://127.0.0.1:${server.port}/ords/shop`, statements, stop: () => server.stop(true) };
};

describe("oracle against a fake ords rest enabled sql endpoint", () => {
	const db = oracleDb();
	const ords = fakeOrds(db, 2);
	afterAll(() => ords.stop());
	process.env.FAMILY_ORACLE_PASSWORD = "tiger";
	const config = () => ({ url: ords.url, username: "shop", password: "env:FAMILY_ORACLE_PASSWORD" });

	familyContract({
		kindId: "oracle",
		config,
		table: "SHOP.ORDERS",
		columns: ["ID", "NAME", "TOTAL", "QTY"],
		rowCount: 5,
		firstName: ["NAME", "first"],
		incremental: {
			column: "ID",
			grow: () => {
				db.run(`insert into "SHOP"."ORDERS" values (6, 'sixth', 1, 1)`);
			},
		},
	});

	test("pages through results and uses fetch first instead of limit", async () => {
		const out = await kind().read(
			{ url: ords.url, username: "shop", password: "tiger", query: "select id, name from \"SHOP\".\"ORDERS\" where id <= 5" },
			{ limit: 4, cursor: null, incremental: false },
		);
		expect(out.rows).toEqual([
			{ ID: 1, NAME: "first" },
			{ ID: 2, NAME: "second" },
			{ ID: 3, NAME: "third" },
			{ ID: 4, NAME: "fourth" },
		]);
		expect(ords.statements.at(-1)).toContain(") q fetch first 4 rows only");
	});

	test("infers column types from the data dictionary", async () => {
		const cols = await kind().infer({ url: ords.url, username: "shop", password: "tiger" }, { table: "SHOP.ORDERS" });
		expect(cols.map((c) => [c.name, c.type, c.nullable])).toEqual([
			["ID", "LONG", false],
			["NAME", "STRING", false],
			["TOTAL", "DOUBLE", true],
			["QTY", "LONG", true],
		]);
		expect(mapOracleType("TIMESTAMP(6) WITH TIME ZONE")).toBe("TIMESTAMP");
		expect(mapOracleType("BLOB")).toBe("BINARY");
	});

	test("ora errors, bad passwords and literal secrets are refused", async () => {
		await expect(
			kind().read(
				{ url: ords.url, username: "shop", password: "tiger", query: "select * from missing_table" },
				{ limit: 1, cursor: null, incremental: false },
			),
		).rejects.toThrow("ORA-00942");
		await expect(kind().test({ url: ords.url, username: "shop", password: "wrong" })).rejects.toThrow("http 401");
		expect(() => resolveConfig(kind(), { url: ords.url, username: "shop", password: "literal" })).toThrow();
	});
});
