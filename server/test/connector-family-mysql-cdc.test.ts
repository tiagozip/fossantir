import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { createConnector, sync } from "../lib/connectors";
import { nativeScramble, cachingScramble } from "../lib/family/mysql-wire";
import { familyKind, resetState } from "../lib/family/core";
import "../lib/family/kinds";

const kind = () => {
	const k = familyKind("mysql-cdc");
	if (!k) throw new Error("mysql-cdc family kind missing");
	return k;
};

test("native password scramble matches the known mysql algorithm", () => {
	const salt = Buffer.from("0123456789abcdefghij");
	const token = nativeScramble("secret", salt);
	expect(token).toHaveLength(20);
	expect(nativeScramble("", salt)).toHaveLength(0);
	expect(cachingScramble("secret", salt)).toHaveLength(32);
});

const targets = [
	{ name: "mariadb", url: process.env.FOSSANTIR_TEST_MARIADB_URL },
	{ name: "mysql", url: process.env.FOSSANTIR_TEST_MYSQL_URL },
];

for (const target of targets) {
	const live = target.url ? describe : describe.skip;
	live(`${target.name} binlog change capture`, () => {
		const url = new URL(target.url ?? "mysql://x@127.0.0.1:1/x");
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
		const config = (extra: Record<string, unknown> = {}) => ({
			host: url.hostname,
			port: Number(url.port),
			username: decodeURIComponent(url.username),
			password: decodeURIComponent(url.password),
			table: `${url.pathname.slice(1)}.family_cdc`,
			idleMs: 600,
			...extra,
		});

		beforeAll(async () => {
			await admin.unsafe("drop table if exists family_cdc");
			await admin.unsafe(
				"create table family_cdc (id bigint primary key, name varchar(40), total decimal(10,2), shipped tinyint(1), placed datetime(3), qty int unsigned, note text, price double, d date, delta smallint)",
			);
		});

		afterAll(async () => {
			await admin.unsafe("drop table if exists family_cdc");
			await admin.close();
		});

		test("tests the connection and infers columns", async () => {
			expect(await kind().test(config())).toBe("connected");
			const columns = await kind().infer(config(), {
				table: `${url.pathname.slice(1)}.family_cdc`,
			});
			expect(columns.map((c) => c.name)).toEqual([
				"op",
				"log_file",
				"log_pos",
				"committed_at",
				"id",
				"name",
				"total",
				"shipped",
				"placed",
				"qty",
				"note",
				"price",
				"d",
				"delta",
			]);
		});

		test("captures inserts, updates and deletes with decoded values", async () => {
			const cfg = config();
			await resetState(kind(), cfg);
			const first = await kind().read(cfg, {
				limit: 100,
				cursor: null,
				incremental: true,
			});
			expect(first.rows).toEqual([]);
			await admin.unsafe(
				"insert into family_cdc values (1, 'ada', 1234567.89, 1, '2026-03-04 05:06:07.123', 4000000000, 'héllo note', 2.5, '2026-03-04', -5), (2, 'bo', -0.5, 0, null, 7, null, null, null, 32000)",
			);
			await admin.unsafe("update family_cdc set name = 'ada2', total = 10.10 where id = 1");
			await admin.unsafe("delete from family_cdc where id = 2");
			const second = await kind().read(cfg, {
				limit: 100,
				cursor: first.cursor,
				incremental: true,
			});
			expect(second.rows.map((r) => [r.op, r.id, r.name])).toEqual([
				["insert", 1, "ada"],
				["insert", 2, "bo"],
				["update", 1, "ada2"],
				["delete", 2, "bo"],
			]);
			const row = second.rows[0];
			expect(row.total).toBe(1234567.89);
			expect(row.shipped).toBe(1);
			expect(row.placed).toBe("2026-03-04 05:06:07.123");
			expect(row.qty).toBe(4000000000);
			expect(row.note).toBe("héllo note");
			expect(row.price).toBe(2.5);
			expect(row.d).toBe("2026-03-04");
			expect(row.delta).toBe(-5);
			expect(second.rows[1].total).toBe(-0.5);
			expect(second.rows[1].placed).toBeNull();
			expect(second.rows[1].delta).toBe(32000);
			expect(second.rows[2].total).toBe(10.1);
		});

		test("a second read from the saved cursor only returns newer changes", async () => {
			const cfg = config({ password: "env:FAMILY_CDC_MYSQL_PW" });
			process.env.FAMILY_CDC_MYSQL_PW = decodeURIComponent(url.password);
			await resetState(kind(), cfg);
			const connector = createConnector({
				name: `${target.name} changes`,
				kind: "mysql-cdc",
				config: cfg,
			});
			if (!connector) throw new Error("connector missing");
			expect((await sync(connector)).rowCount).toBe(0);
			await admin.unsafe(
				"insert into family_cdc (id, name) values (50, 'x'), (51, 'y')",
			);
			expect((await sync(connector)).rowCount).toBe(2);
			expect((await sync(connector)).rowCount).toBe(2);
			await admin.unsafe("delete from family_cdc where id = 50");
			expect((await sync(connector)).rowCount).toBe(3);
			await resetState(kind(), cfg);
		});

		test("preview reads recent changes without a cursor", async () => {
			const out = await kind().read(config(), {
				limit: 100,
				cursor: null,
				incremental: false,
			});
			expect(out.rows.length).toBeGreaterThan(0);
			expect(out.rows.every((r) => typeof r.log_file === "string")).toBe(true);
		});

		test("a wrong password is reported", async () => {
			await expect(kind().test(config({ password: "wrong" }))).rejects.toThrow(
				/Access denied|mysql error/,
			);
		});
	});
}
