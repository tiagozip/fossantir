import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "fossantir-sqlite-"));
const outside = mkdtempSync(join(tmpdir(), "fossantir-outside-"));
process.env.FOSSANTIR_SQLITE_DIR = dir;

const { previewRows } = await import("../lib/dataset-rows");
const { mapSqlType } = await import("../lib/connector-sql");
const { schemaOf } = await import("../lib/store");
const { default: connectors } = await import("../services/connectors");
const { default: sqlKinds } = await import("../services/connector-kind-sql");
const { userContext } = await import("../lib/current-user");

type Ctx = Parameters<typeof connectors.handle>[0];

const call = async (
	service: typeof connectors,
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	};
	return (await service.handle(ctx)) as Response;
};

const api = (path: string, method: string, body?: unknown) =>
	call(connectors, `/fossantir/api/connectors${path}`, method, body);
const sqlApi = (path: string, method: string, body?: unknown) =>
	call(sqlKinds, `/fossantir/api/connectors/sql${path}`, method, body);

const createAndSync = async (config: Record<string, unknown>, kind = "sqlite") => {
	const created = await api("", "POST", { name: `t-${Math.random()}`, kind, config });
	expect(created.status).toBe(201);
	const { id } = await created.json();
	return {
		id,
		sync: async () => {
			const res = await api(`/${id}/sync`, "POST");
			return { status: res.status, body: await res.json() };
		},
	};
};

let db: Database;

beforeAll(() => {
	db = new Database(join(dir, "shop.db"));
	db.run(
		"create table orders (id integer primary key, name text not null, total real, paid boolean, note text)",
	);
	db.run("create table notes (id integer, body text)");
	db.run(
		"insert into orders values (1, 'first', 12.5, 1, null), (2, 'second', 20.25, 0, 'x'), (3, 'third', 7.5, 1, null)",
	);
	db.run("insert into notes values (10, 'a'), (11, 'b')");
	mkdirSync(join(dir, "sub"));
	const secret = new Database(join(outside, "secret.db"));
	secret.run("create table s (id integer)");
	secret.close();
	symlinkSync(join(outside, "secret.db"), join(dir, "link.db"));
});

afterAll(() => {
	db.close();
	rmSync(dir, { recursive: true, force: true });
	rmSync(outside, { recursive: true, force: true });
});

describe("type mapping", () => {
	test("sqlite affinities", () => {
		expect(mapSqlType("sqlite", "INTEGER")).toBe("LONG");
		expect(mapSqlType("sqlite", "varchar(20)")).toBe("STRING");
		expect(mapSqlType("sqlite", "REAL")).toBe("DOUBLE");
		expect(mapSqlType("sqlite", "boolean")).toBe("BOOLEAN");
		expect(mapSqlType("sqlite", "")).toBe("STRING");
		expect(mapSqlType("sqlite", "BLOB")).toBe("BINARY");
	});
	test("mysql column types", () => {
		expect(mapSqlType("mysql", "int(11)")).toBe("INTEGER");
		expect(mapSqlType("mysql", "tinyint(1)")).toBe("BOOLEAN");
		expect(mapSqlType("mysql", "bigint unsigned")).toBe("LONG");
		expect(mapSqlType("mysql", "decimal(10,2)")).toBe("DOUBLE");
		expect(mapSqlType("mysql", "datetime")).toBe("TIMESTAMP");
		expect(mapSqlType("mysql", "varchar(255)")).toBe("STRING");
	});
});

describe("sqlite connector", () => {
	test("kinds are listed with a secret password on mysql", async () => {
		const res = await api("/kinds", "GET");
		const kinds = (await res.json()) as Array<{
			id: string;
			configFields: Array<{ key: string; secret?: boolean }>;
		}>;
		expect(kinds.map((k) => k.id)).toEqual(
			expect.arrayContaining(["sqlite", "mysql"]),
		);
		const mysql = kinds.find((k) => k.id === "mysql");
		expect(mysql?.configFields.find((f) => f.key === "password")?.secret).toBe(
			true,
		);
	});

	test("connection test and introspection map column types", async () => {
		const config = { path: "shop.db" };
		const ok = await sqlApi("/test", "POST", { kind: "sqlite", config });
		expect(await ok.json()).toEqual({ ok: true });
		const res = await sqlApi("/tables", "POST", { kind: "sqlite", config });
		const { tables } = (await res.json()) as {
			tables: Array<{
				name: string;
				columns: Array<{ name: string; type: string; nullable: boolean }>;
			}>;
		};
		expect(tables.map((t) => t.name)).toEqual(["notes", "orders"]);
		const orders = tables.find((t) => t.name === "orders");
		expect(orders?.columns.map((c) => [c.name, c.type, c.nullable])).toEqual([
			["id", "LONG", false],
			["name", "STRING", false],
			["total", "DOUBLE", true],
			["paid", "BOOLEAN", true],
			["note", "STRING", true],
		]);
	});

	test("full sync of a table materializes rows and schema", async () => {
		const connector = await createAndSync({ path: "shop.db", table: "orders" });
		const { status, body } = await connector.sync();
		expect(status).toBe(200);
		expect(body.result.rowCount).toBe(3);
		const types = Object.fromEntries(
			body.result.fields.map((f: { name: string; type: string }) => [
				f.name,
				f.type,
			]),
		);
		expect(types).toMatchObject({
			id: "INTEGER",
			name: "STRING",
			total: "DOUBLE",
		});
		const preview = await previewRows(body.result.datasetRid, 10);
		expect(preview.columns).toEqual(["id", "name", "total", "paid", "note"]);
		expect(preview.rows).toHaveLength(3);
		expect(preview.rows[1].slice(0, 3)).toEqual(["2", "second", "20.25"]);
		expect(
			schemaOf(body.result.datasetRid, "master")?.fields.map((f) => f.name),
		).toEqual(["id", "name", "total", "paid", "note"]);
	});

	test("a second table syncs independently", async () => {
		const connector = await createAndSync({ path: "shop.db", table: "notes" });
		const { body } = await connector.sync();
		expect(body.result.rowCount).toBe(2);
		expect(body.result.fields.map((f: { name: string }) => f.name)).toEqual([
			"id",
			"body",
		]);
	});

	test("custom query reads are capped by rowLimit", async () => {
		const connector = await createAndSync({
			path: "shop.db",
			query: "select name, total from orders where total > 5 order by id;",
			rowLimit: 2,
		});
		const { body } = await connector.sync();
		expect(body.result.rowCount).toBe(2);
		const preview = await previewRows(body.result.datasetRid, 10);
		expect(preview.rows.map((r) => r[0])).toEqual(["first", "second"]);
	});

	test("incremental sync picks up new rows through the persisted cursor", async () => {
		db.run("create table if not exists events (id integer, label text)");
		db.run("delete from events");
		db.run("insert into events values (1, 'a'), (2, 'b')");
		const connector = await createAndSync({
			path: "shop.db",
			table: "events",
			incrementalColumn: "id",
			rowLimit: 1000,
		});
		const first = await connector.sync();
		expect(first.body.result.rowCount).toBe(2);

		db.run("insert into events values (3, 'c'), (4, 'd')");
		const second = await connector.sync();
		expect(second.body.result.rowCount).toBe(4);
		const preview = await previewRows(second.body.result.datasetRid, 10);
		expect(preview.rows.map((r) => r[0])).toEqual(["1", "2", "3", "4"]);
		expect(second.body.result.fields.map((f: { type: string }) => f.type)).toEqual([
			"INTEGER",
			"STRING",
		]);

		const idle = await connector.sync();
		expect(idle.body.result.rowCount).toBe(4);

		const reset = await sqlApi("/cursor", "DELETE", {
			kind: "sqlite",
			config: {
				path: "shop.db",
				table: "events",
				incrementalColumn: "id",
				rowLimit: 1000,
			},
		});
		expect(await reset.json()).toEqual({ reset: true, cursor: null });
		const full = await connector.sync();
		expect(full.body.result.rowCount).toBe(4);
	});

	test("paths outside the data directory are refused", async () => {
		for (const path of [
			"../etc/passwd",
			"/etc/passwd",
			join(outside, "secret.db"),
			"link.db",
			"missing.db",
		]) {
			const connector = await createAndSync({ path, table: "s" });
			const { status, body } = await connector.sync();
			expect(status).toBe(502);
			expect(body.error).toMatch(/inside the sqlite data directory|not found/);
		}
	});

	test("bad config is rejected", async () => {
		const unknownTable = await (
			await createAndSync({ path: "shop.db", table: "nope" })
		).sync();
		expect(unknownTable.body.error).toContain("table not found");
		const badQuery = await (
			await createAndSync({ path: "shop.db", query: "delete from orders" })
		).sync();
		expect(badQuery.body.error).toContain("select");
		const stacked = await (
			await createAndSync({
				path: "shop.db",
				query: "select 1; select 2",
			})
		).sync();
		expect(stacked.body.error).toContain("single statement");
		const badColumn = await (
			await createAndSync({
				path: "shop.db",
				table: "orders",
				incrementalColumn: "nope",
			})
		).sync();
		expect(badColumn.body.error).toContain("incremental column not found");
		const both = await (
			await createAndSync({ path: "shop.db", table: "orders", query: "select 1" })
		).sync();
		expect(both.body.error).toContain("not both");
	});

	test("the sql helper routes are admin only", async () => {
		const member = {
			id: "11111111-1111-1111-1111-111111111111",
			username: "member",
			displayName: "Member",
			email: "member@example.com",
			isAdmin: false,
		};
		const denied = await userContext.run(member, () =>
			sqlApi("/test", "POST", { kind: "sqlite", config: { path: "shop.db" } }),
		);
		expect(denied.status).toBe(403);
	});
});

describe("mysql connector", () => {
	test("password must be a secret reference", async () => {
		const res = await api("", "POST", {
			name: "mysql literal",
			kind: "mysql",
			config: { host: "h", database: "d", password: "hunter2", table: "t" },
		});
		expect(res.status).toBe(400);
		expect((await res.json()).error).toContain("secret reference");
	});

	test("an unreachable server fails the sync without leaking the password", async () => {
		process.env.FOSSANTIR_TEST_MYSQL_PW = "hunter2-secret";
		const connector = await createAndSync(
			{
				host: "127.0.0.1",
				port: 1,
				database: "d",
				password: "env:FOSSANTIR_TEST_MYSQL_PW",
				table: "t",
			},
			"mysql",
		);
		const { status, body } = await connector.sync();
		expect(status).toBe(502);
		expect(JSON.stringify(body)).not.toContain("hunter2-secret");
	});

	const live = process.env.FOSSANTIR_TEST_MYSQL ? test : test.skip;

	live("full and incremental sync against a live server", async () => {
		const url = new URL(process.env.FOSSANTIR_TEST_MYSQL as string);
		process.env.FOSSANTIR_TEST_MYSQL_LIVE_PW = decodeURIComponent(url.password);
		const { SQL } = await import("bun");
		const admin = new SQL(url.toString());
		await admin.unsafe("drop table if exists fossantir_conn_test");
		await admin.unsafe(
			"create table fossantir_conn_test (id int primary key, label varchar(20), flag tinyint(1), amount decimal(10,2))",
		);
		await admin.unsafe(
			"insert into fossantir_conn_test values (1, 'a', 1, 1.50), (2, 'b', 0, 2.25)",
		);
		const config = {
			host: url.hostname,
			port: Number(url.port || 3306),
			database: url.pathname.slice(1),
			username: decodeURIComponent(url.username),
			password: "env:FOSSANTIR_TEST_MYSQL_LIVE_PW",
			table: "fossantir_conn_test",
			incrementalColumn: "id",
		};
		try {
			const res = await sqlApi("/tables", "POST", { kind: "mysql", config });
			const { tables } = await res.json();
			const table = tables.find(
				(t: { name: string }) => t.name === "fossantir_conn_test",
			);
			expect(table.columns.map((c: { type: string }) => c.type)).toEqual([
				"INTEGER",
				"STRING",
				"BOOLEAN",
				"DOUBLE",
			]);
			const connector = await createAndSync(config, "mysql");
			await sqlApi("/cursor", "DELETE", { kind: "mysql", config });
			expect((await connector.sync()).body.result.rowCount).toBe(2);
			await admin.unsafe("insert into fossantir_conn_test values (3, 'c', 1, 3)");
			expect((await connector.sync()).body.result.rowCount).toBe(3);
		} finally {
			await admin.unsafe("drop table if exists fossantir_conn_test");
			await admin.close();
		}
	});
});
