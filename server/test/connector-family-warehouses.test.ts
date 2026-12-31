import { afterAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { familyContract } from "./family-contract";
import { fakeBigquery, fakeSnowflake, warehouseDb } from "./family-warehouse-fakes";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
await import("../lib/family/kinds");
const { familyKind, resolveConfig } = await import("../lib/family/core");

const kind = (id: string) => {
	const k = familyKind(id);
	if (!k) throw new Error(`missing ${id}`);
	return k;
};

const keys = () =>
	generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});

describe("snowflake with oauth", () => {
	const db = warehouseDb("PUBLIC", true);
	const server = fakeSnowflake(db, { oauth: "sf-oauth-token" });
	afterAll(() => server.stop());
	process.env.FAMILY_SF_TOKEN = "sf-oauth-token";

	familyContract({
		kindId: "snowflake",
		config: () => ({
			account: "xy12345.eu-west-1",
			database: "SHOP",
			token: "env:FAMILY_SF_TOKEN",
			endpoint: server.url,
		}),
		table: "PUBLIC.ORDERS",
		columns: ["ID", "NAME", "TOTAL", "QTY"],
		rowCount: 5,
		incremental: {
			column: "ID",
			grow: () => {
				db.run(`insert into "PUBLIC"."ORDERS" values (6, 'sixth', 1, 1)`);
			},
		},
	});

	test("reads every result partition", async () => {
		const out = await kind("snowflake").read(
			{ account: "xy", database: "SHOP", token: "sf-oauth-token", endpoint: server.url, table: "PUBLIC.ORDERS" },
			{ limit: 100, cursor: null, incremental: false },
		);
		expect(out.rows.length).toBeGreaterThanOrEqual(5);
		expect(server.log.some((l) => l.includes("partition=2"))).toBe(true);
	});

	test("converts snowflake wire types", async () => {
		const out = await kind("snowflake").read(
			{ account: "xy", database: "SHOP", token: "sf-oauth-token", endpoint: server.url, query: "select * from typed_sample" },
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(out.rows[0]).toEqual({
			N: 42,
			D: 12.5,
			B: true,
			DT: "2026-01-01",
			TS: "2026-01-01 10:00:00",
			TZ: "2026-01-01 10:00:00",
			V: '{"a":1}',
			R: 1.5,
		});
		expect(out.rows[1].N).toBeNull();
	});

	test("a bad token is a clear error and secrets must be references", async () => {
		await expect(
			kind("snowflake").test({ account: "xy", database: "SHOP", token: "wrong", endpoint: server.url }),
		).rejects.toThrow("401");
		expect(() =>
			resolveConfig(kind("snowflake"), { account: "xy", database: "d", token: "literal" }),
		).toThrow("secret reference");
	});

	test("only select statements are accepted for custom queries", async () => {
		await expect(
			kind("snowflake").read(
				{ account: "xy", database: "SHOP", token: "sf-oauth-token", endpoint: server.url, query: "drop table x" },
				{ limit: 10, cursor: null, incremental: false },
			),
		).rejects.toThrow("select statement");
	});
});

describe("snowflake with key pair auth and async statements", () => {
	const { privateKey, publicKey } = keys();
	const db = warehouseDb("PUBLIC", true);
	const server = fakeSnowflake(db, { publicKey, account: "XY12345", user: "SVC", asyncFirst: true });
	afterAll(() => server.stop());
	process.env.FAMILY_SF_KEY = privateKey;

	test("signs a jwt with the key fingerprint and polls a 202 statement", async () => {
		const config = resolveConfig(kind("snowflake"), {
			account: "xy12345.eu-west-1",
			username: "svc",
			privateKey: "env:FAMILY_SF_KEY",
			database: "SHOP",
			endpoint: server.url,
			table: "PUBLIC.ORDERS",
		});
		const out = await kind("snowflake").read(config, { limit: 100, cursor: null, incremental: false });
		expect(out.rows).toHaveLength(5);
		expect(server.log.filter((l) => l.startsWith("GET /api/v2/statements/h")).length).toBeGreaterThan(0);
	});

	test("rejects a key that does not match the registered public key", async () => {
		const other = keys().privateKey;
		await expect(
			kind("snowflake").test({
				account: "xy12345",
				username: "svc",
				privateKey: other,
				database: "SHOP",
				endpoint: server.url,
			}),
		).rejects.toThrow("401");
	});

	test("key pair auth needs a user", async () => {
		await expect(
			kind("snowflake").test({ account: "xy", database: "d", privateKey, endpoint: server.url }),
		).rejects.toThrow("username");
	});
});

describe("bigquery with a service account", () => {
	const { privateKey, publicKey } = keys();
	const db = warehouseDb("shop");
	const server = fakeBigquery(db, { token: "bq-access", jwtPublicKey: publicKey, slow: true });
	afterAll(() => server.stop());
	process.env.FAMILY_BQ_KEY = JSON.stringify({
		client_email: "svc@proj.iam.gserviceaccount.com",
		private_key: privateKey,
		token_uri: `${server.url}/token`,
	});

	familyContract({
		kindId: "bigquery",
		config: () => ({
			projectId: "proj",
			serviceAccountKey: "env:FAMILY_BQ_KEY",
			endpoint: server.url,
		}),
		table: "shop.orders",
		columns: ["id", "name", "total", "qty"],
		rowCount: 5,
		incremental: {
			column: "id",
			grow: () => {
				db.run(`insert into "shop".orders values (6, 'sixth', 1, 1)`);
			},
		},
	});

	test("polls incomplete jobs, follows page tokens and fetched a token once", async () => {
		expect(server.log.some((l) => l.includes("pageToken="))).toBe(true);
		expect(server.log.some((l) => l.startsWith("GET /bigquery/v2/projects/proj/queries/job"))).toBe(true);
		expect(server.log.filter((l) => l.includes("/token")).length).toBe(1);
	});

	test("decodes bigquery wire types including records and arrays", async () => {
		const out = await kind("bigquery").read(
			{ projectId: "proj", accessToken: "bq-access", endpoint: server.url, query: "select * from typed_sample" },
			{ limit: 10, cursor: null, incremental: false },
		);
		expect(out.rows[0]).toEqual({
			n: 42,
			f: 1.5,
			b: true,
			ts: "2026-01-01 10:00:00",
			rec: '{"x":7,"y":"why"}',
			arr: "[1,2]",
		});
		expect(out.rows[1]).toMatchObject({ n: null, b: null, arr: "[]" });
	});

	test("lists datasets as folders, then tables", async () => {
		const config = { projectId: "proj", accessToken: "bq-access", endpoint: server.url };
		const top = await kind("bigquery").explore(config, "");
		expect(top).toEqual([{ name: "shop", path: "shop", kind: "directory" }]);
		const tables = await kind("bigquery").explore(config, "shop");
		expect(tables.map((t) => t.path)).toEqual(["shop.notes", "shop.orders"]);
	});

	test("an invalid token is refused and a bad service account key is a config error", async () => {
		await expect(
			kind("bigquery").test({ projectId: "proj", accessToken: "nope", endpoint: server.url }),
		).rejects.toThrow("401");
		await expect(
			kind("bigquery").test({ projectId: "proj", serviceAccountKey: "{}", endpoint: server.url }),
		).rejects.toThrow("client_email");
	});
});

describe("redshift", () => {
	test("is the postgres protocol with redshift defaults", () => {
		const k = kind("redshift");
		expect(k.configFields.find((f) => f.key === "port")?.default).toBe(5439);
		expect(k.category).toBe("warehouse");
		expect(k.configFields.find((f) => f.key === "password")?.secret).toBe(true);
	});

	test("reads through a postgres wire server with the redshift kind", async () => {
		const url = process.env.FOSSANTIR_PG ?? "";
		const { SQL } = await import("bun");
		const admin = new SQL(url, { max: 1 });
		await admin.unsafe("drop schema if exists family_rs cascade");
		await admin.unsafe("create schema family_rs");
		await admin.unsafe("create table family_rs.events (id int, kind text)");
		await admin.unsafe("insert into family_rs.events values (1, 'a'), (2, 'b')");
		try {
			const u = new URL(url);
			const config = {
				host: u.hostname,
				port: Number(u.port),
				database: u.pathname.slice(1),
				username: u.username,
				password: u.password,
				ssl: false,
				table: "family_rs.events",
			};
			const out = await kind("redshift").read(config, { limit: 10, cursor: null, incremental: false });
			expect(out.rows).toEqual([{ id: 1, kind: "a" }, { id: 2, kind: "b" }]);
			const cols = await kind("redshift").infer(config, { table: "family_rs.events" });
			expect(cols.map((c) => c.type)).toEqual(["INTEGER", "STRING"]);
		} finally {
			await admin.unsafe("drop schema if exists family_rs cascade");
			await admin.close();
		}
	});
});
