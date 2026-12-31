import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { createConnector, sync } from "../lib/connectors";
import { familyKind } from "../lib/family/core";
import "../lib/family/kinds";

const targets = [
	{ id: "mysql", url: process.env.FOSSANTIR_TEST_MYSQL_URL },
	{ id: "mariadb", url: process.env.FOSSANTIR_TEST_MARIADB_URL },
];

for (const target of targets) {
	const live = target.url ? describe : describe.skip;
	live(`${target.id} live`, () => {
		const url = new URL(target.url ?? "mysql://x@127.0.0.1:1/x");
		const envName = `FAMILY_${target.id.toUpperCase()}_PW`;
		const admin = new SQL({
			adapter: "mysql",
			hostname: url.hostname,
			port: Number(url.port),
			database: url.pathname.slice(1),
			username: decodeURIComponent(url.username),
			password: decodeURIComponent(url.password),
			max: 1,
			allowPublicKeyRetrieval: true,
		} as ConstructorParameters<typeof SQL>[0]);
		const config = (extra: Record<string, unknown> = {}, ref = false) => ({
			host: url.hostname,
			port: Number(url.port),
			database: url.pathname.slice(1),
			username: decodeURIComponent(url.username),
			password: ref ? `env:${envName}` : decodeURIComponent(url.password),
			allowPublicKeyRetrieval: true,
			...extra,
		});
		const kind = () => {
			const k = familyKind(target.id);
			if (!k) throw new Error(`${target.id} family kind missing`);
			return k;
		};

		beforeAll(async () => {
			process.env[envName] = decodeURIComponent(url.password);
			await admin.unsafe("drop table if exists family_orders");
			await admin.unsafe(
				"create table family_orders (id bigint primary key, name varchar(40) not null, total decimal(10,2), shipped tinyint(1), placed datetime)",
			);
			await admin.unsafe(
				"insert into family_orders values (1, 'first', 12.50, 1, '2026-01-01 10:00:00'), (2, 'second', 20, 0, '2026-01-02 10:00:00')",
			);
		});

		afterAll(async () => {
			await admin.unsafe("drop table if exists family_orders");
			await admin.close();
		});

		test("tests the connection and lists tables", async () => {
			expect(await kind().test(config())).toBe("connected");
			const tables = await kind().explore(config(), "");
			expect(tables.map((t) => t.name)).toContain("family_orders");
		});

		test("infers columns", async () => {
			const columns = await kind().infer(config(), {
				table: "family_orders",
			});
			expect(columns.map((c) => c.name)).toEqual([
				"id",
				"name",
				"total",
				"shipped",
				"placed",
			]);
			expect(columns[0].type).toBe("LONG");
		});

		test("reads rows and syncs incrementally", async () => {
			const full = await kind().read(config({ table: "family_orders" }), {
				limit: 10,
				cursor: null,
				incremental: false,
			});
			expect(full.rows.length).toBe(2);
			const connector = createConnector({
				name: `${target.id} orders`,
				kind: target.id,
				config: config({ table: "family_orders", incrementalColumn: "id" }, true),
			});
			if (!connector) throw new Error("connector missing");
			expect((await sync(connector)).rowCount).toBe(2);
			await admin.unsafe(
				"insert into family_orders values (3, 'third', 5, 1, '2026-01-03 10:00:00')",
			);
			expect((await sync(connector)).rowCount).toBeGreaterThanOrEqual(1);
		});
	});
}

test("mysql family aliases are registered", () => {
	for (const id of ["tidb", "singlestore", "mariadb", "mysql"])
		expect(familyKind(id)?.id).toBe(id);
});
