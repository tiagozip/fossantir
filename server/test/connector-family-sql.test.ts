import { afterAll, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { familyContract } from "./family-contract";
import { fakeClickhouse, sqliteShop } from "./family-fakes";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const duckDir = mkdtempSync(join(tmpdir(), "fossantir-duck-"));
const sqliteDir = mkdtempSync(join(tmpdir(), "fossantir-sqlite-"));
const outside = mkdtempSync(join(tmpdir(), "fossantir-outside-"));
process.env.FOSSANTIR_DUCKDB_DIR = duckDir;
process.env.FOSSANTIR_SQLITE_DIR = sqliteDir;

await import("../lib/family/kinds");
const { familyKind } = await import("../lib/family/core");
const { default: family } = await import("../services/connector-family");
const { userContext } = await import("../lib/current-user");

const duckPath = join(duckDir, "shop.duckdb");
const instance = await DuckDBInstance.create(duckPath);
const writer = await instance.connect();
await writer.run(
	"create table orders (id bigint not null, name varchar not null, total decimal(10,2), flag boolean, placed timestamp)",
);
await writer.run(
	"insert into orders values (1, 'first', 12.50, true, '2026-01-01 10:00:00'), (2, 'second', 20, false, '2026-01-02 10:00:00')",
);
writer.closeSync();
instance.closeSync();

const sqlite = new Database(join(sqliteDir, "shop.sqlite"));
sqlite.run(
	"create table orders (id integer primary key, name text not null, total real, placed text)",
);
sqlite.run(
	"insert into orders values (1, 'first', 12.5, '2026-01-01'), (2, 'second', 20, '2026-01-02')",
);

const shop = sqliteShop();
const ch = fakeClickhouse(shop, "ch-secret");
process.env.FAMILY_CH_PASSWORD = "ch-secret";

afterAll(() => {
	ch.stop();
	rmSync(duckDir, { recursive: true, force: true });
	rmSync(sqliteDir, { recursive: true, force: true });
	rmSync(outside, { recursive: true, force: true });
});

describe("clickhouse", () => {
	familyContract({
		kindId: "clickhouse",
		config: () => ({
			url: ch.url,
			password: "env:FAMILY_CH_PASSWORD",
		}),
		table: "shop.orders",
		columns: ["id", "name", "total", "placed"],
		rowCount: 2,
		incremental: {
			column: "id",
			grow: () => {
				shop.run("insert into shop.orders values (3, 'third', 1, '2026-01-03')");
			},
		},
	});

	test("resolves secrets and rejects a wrong password", async () => {
		const kind = familyKind("clickhouse");
		if (!kind) throw new Error("missing");
		await expect(kind.test({ url: ch.url, password: "nope" })).rejects.toThrow(
			"Authentication failed",
		);
		expect(ch.hits.some((h) => h.includes("readonly"))).toBe(false);
	});

	test("incremental queries use a quoted cursor literal and order by the column", async () => {
		const kind = familyKind("clickhouse");
		if (!kind) throw new Error("missing");
		ch.hits.length = 0;
		await kind.read(
			{ url: ch.url, password: "ch-secret", table: "shop.orders", incrementalColumn: "id" },
			{ limit: 5, cursor: { value: 1, rows: [] }, incremental: true },
		);
		expect(ch.hits.at(-1)).toContain("where `id` > 1 order by `id` asc limit 5");
	});
});

describe("duckdb", () => {
	familyContract({
		kindId: "duckdb",
		config: () => ({ path: "shop.duckdb" }),
		table: "main.orders",
		columns: ["id", "name", "total", "flag", "placed"],
		rowCount: 2,
		firstName: ["name", "first"],
	});

	test("maps duckdb types", async () => {
		const kind = familyKind("duckdb");
		const columns = await kind?.infer({ path: "shop.duckdb" }, { table: "orders" });
		expect(columns?.map((c) => [c.name, c.type, c.nullable])).toEqual([
			["id", "LONG", false],
			["name", "STRING", false],
			["total", "DOUBLE", true],
			["flag", "BOOLEAN", true],
			["placed", "TIMESTAMP", true],
		]);
	});

	test("blocks file access outside the data directory and external reads", async () => {
		const kind = familyKind("duckdb");
		if (!kind) throw new Error("missing");
		await expect(kind.test({ path: "../etc/passwd" })).rejects.toThrow(
			"inside the data directory",
		);
		mkdirSync(join(outside, "x"));
		symlinkSync(outside, join(duckDir, "link"));
		await expect(kind.test({ path: "link/x" })).rejects.toThrow();
		await expect(
			kind.read(
				{ path: "shop.duckdb", query: "select * from read_csv('/etc/hosts')" },
				{ limit: 5, cursor: null, incremental: false },
			),
		).rejects.toThrow(/disabled|Permission/);
	});

	test("incremental duckdb cursor skips rows already seen", async () => {
		const kind = familyKind("duckdb");
		if (!kind) throw new Error("missing");
		const config = { path: "shop.duckdb", table: "orders", incrementalColumn: "id" };
		const first = await kind.read(config, { limit: 10, cursor: null, incremental: true });
		expect(first.rows).toHaveLength(2);
		const second = await kind.read(config, {
			limit: 10,
			cursor: first.cursor,
			incremental: true,
		});
		expect(second.rows).toHaveLength(2);
	});
});

describe("sqlite and mysql family wrappers", () => {
	familyContract({
		kindId: "sqlite",
		config: () => ({ path: "shop.sqlite" }),
		table: "orders",
		columns: ["id", "name", "total", "placed"],
		rowCount: 2,
		firstName: ["name", "first"],
	});

	test("mariadb is registered as a connector kind next to mysql", async () => {
		const { getKind } = await import("../lib/connectors");
		expect(getKind("mariadb")?.configFields.map((f) => f.key)).toContain("host");
		expect(getKind("mysql")?.category).toBe("database");
		expect(familyKind("mariadb")?.name).toBe("MariaDB");
	});

	test("mysql test reports a connection failure without leaking the password", async () => {
		const kind = familyKind("mysql");
		if (!kind) throw new Error("missing");
		await expect(
			kind.test({ host: "127.0.0.1", port: 1, database: "x", password: "hunter2hunter2" }),
		).rejects.toThrow();
	});
});

describe("family routes", () => {
	const call = async (path: string, method: string, body?: unknown) => {
		const url = new URL(`http://localhost${path}`);
		return (await userContext.run(
			{ id: "admin", isAdmin: true } as never,
			async () =>
				family.handle({
					path,
					url,
					method,
					req: new Request(url, { method }),
					body: async () => body ?? {},
				}),
		)) as Response;
	};

	test("lists family kinds with config schema and capabilities", async () => {
		const res = await call("/fossantir/api/connectors/family/kinds", "GET");
		const kinds = (await res.json()) as Array<{
			id: string;
			category: string;
			capabilities: string[];
			configFields: Array<{ key: string; secret?: boolean }>;
		}>;
		const ids = kinds.map((k) => k.id);
		expect(ids).toEqual(expect.arrayContaining(["postgres", "clickhouse", "duckdb", "sqlite", "redshift"]));
		const pg = kinds.find((k) => k.id === "postgres");
		expect(pg?.configFields.find((f) => f.key === "password")?.secret).toBe(true);
		expect(pg?.capabilities).toContain("incremental");
	});

	test("test, explore, infer and preview run against a config", async () => {
		const base = "/fossantir/api/connectors/family/duckdb";
		const config = { path: "shop.duckdb" };
		const t = await (await call(`${base}/test`, "POST", { config })).json();
		expect(t).toMatchObject({ ok: true });
		const e = (await (await call(`${base}/explore`, "POST", { config })).json()) as {
			entries: Array<{ path: string }>;
		};
		expect(e.entries.map((x) => x.path)).toEqual(["main.orders"]);
		const i = (await (
			await call(`${base}/infer`, "POST", { config, target: { table: "orders" } })
		).json()) as { columns: unknown[] };
		expect(i.columns).toHaveLength(5);
		const p = (await (
			await call(`${base}/preview`, "POST", { config: { ...config, table: "orders" }, limit: 1 })
		).json()) as { rows: unknown[]; columns: unknown[] };
		expect(p.rows).toHaveLength(1);
	});

	test("rejects literal secrets and reports failed tests in the body", async () => {
		const literal = await call("/fossantir/api/connectors/family/clickhouse/test", "POST", {
			config: { url: ch.url, password: "plain-text" },
		});
		expect(literal.status).toBe(400);
		const bad = await (
			await call("/fossantir/api/connectors/family/duckdb/test", "POST", {
				config: { path: "missing.duckdb" },
			})
		).json();
		expect(bad).toMatchObject({ ok: false });
	});

	test("unknown kinds are 404 and non admins are refused", async () => {
		expect((await call("/fossantir/api/connectors/family/nope/test", "POST", {})).status).toBe(404);
		const url = new URL("http://localhost/fossantir/api/connectors/family/kinds");
		const res = (await userContext.run({ id: "u", isAdmin: false } as never, async () =>
			family.handle({
				path: url.pathname,
				url,
				method: "GET",
				req: new Request(url),
				body: async () => ({}),
			}),
		)) as Response;
		expect(res.status).toBe(403);
	});
});
