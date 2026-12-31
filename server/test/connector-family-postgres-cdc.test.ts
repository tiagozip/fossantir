import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { chmodSync, chownSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnector, sync } from "../lib/connectors";
import { familyKind, readState, resetState } from "../lib/family/core";
import "../lib/family/kinds";
import { formatLsn, parseLsn } from "../lib/family/pgrepl";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const pgConfig = Bun.which("pg_config");
const pgBin = pgConfig ? Bun.spawnSync([pgConfig, "--bindir"]).stdout.toString().trim() : "/usr/lib/postgresql/17/bin";
const initdb = Bun.which("initdb") ?? join(pgBin, "initdb");
const pgctl = join(initdb, "..", "pg_ctl");
const root = process.getuid?.() === 0;
const canStart = existsSync(initdb) && existsSync(pgctl) && (!root || Boolean(Bun.which("runuser")));
let privateDir = "";
let url = process.env.FOSSANTIR_TEST_PG_CDC_URL;

const runPg = async (args: string[]) => {
	const command = root ? ["runuser", "-u", "postgres", "--", ...args] : args;
	const proc = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
	const [out, error] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
	if ((await proc.exited) !== 0) throw new Error(`${args[0]} failed: ${out}${error}`);
};

if (!url && canStart) {
	privateDir = mkdtempSync(join(tmpdir(), "fossantir-cdc-"));
	if (root) {
		const id = Bun.spawnSync(["id", "-u", "postgres"]);
		const group = Bun.spawnSync(["id", "-g", "postgres"]);
		if (id.exitCode !== 0 || group.exitCode !== 0) throw new Error("postgres user is required for private CDC fixture");
		chownSync(privateDir, Number(id.stdout.toString().trim()), Number(group.stdout.toString().trim()));
	}
	const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
	const port = probe.port;
	probe.stop(true);
	const passwordFile = join(privateDir, "password");
	writeFileSync(passwordFile, "cdc-test-password\n");
	chmodSync(passwordFile, 0o644);
	await runPg([initdb, "-D", join(privateDir, "data"), "-U", "fossantir", "--auth=scram-sha-256", `--pwfile=${passwordFile}`, "--locale=C", "-E", "UTF8", "--no-sync"]);
	await runPg([pgctl, "-D", join(privateDir, "data"), "-w", "-l", join(privateDir, "log"), "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off -c wal_level=logical`, "start"]);
	url = `postgres://fossantir:cdc-test-password@127.0.0.1:${port}/postgres`;
}
const live = url ? describe : describe.skip;

afterAll(async () => {
	if (!privateDir) return;
	await runPg([pgctl, "-D", join(privateDir, "data"), "-m", "immediate", "-w", "stop"]);
	rmSync(privateDir, { recursive: true, force: true });
});

const kind = () => {
	const k = familyKind("postgres-cdc");
	if (!k) throw new Error("postgres-cdc family kind missing");
	return k;
};

test("lsn text round trips", () => {
	expect(formatLsn(parseLsn("16/B374D848"))).toBe("16/B374D848");
	expect(parseLsn("0/10")).toBe(16n);
});

live("postgres logical replication against a real server", () => {
	const parsed = new URL(url ?? "postgres://x@127.0.0.1:1/x");
	const admin = new SQL(url ?? "postgres://x@127.0.0.1:1/x", { max: 1 });
	const base = (extra: Record<string, unknown> = {}) => ({
		host: parsed.hostname,
		port: Number(parsed.port),
		database: parsed.pathname.slice(1),
		username: decodeURIComponent(parsed.username),
		password: decodeURIComponent(parsed.password),
		publication: "family_pub",
		slot: "family_slot",
		table: "public.family_cdc",
		idleMs: 800,
		...extra,
	});

	beforeAll(async () => {
		await admin.unsafe(
			"select pg_drop_replication_slot(slot_name) from pg_replication_slots where slot_name like 'family_%'",
		);
		await admin.unsafe("drop publication if exists family_pub");
		await admin.unsafe("drop table if exists family_cdc");
		await admin.unsafe(
			"create table family_cdc (id bigint primary key, name text, total numeric(10,2), shipped boolean)",
		);
		await admin.unsafe("create publication family_pub for table family_cdc");
	});

	afterAll(async () => {
		await admin.unsafe(
			"select pg_drop_replication_slot(slot_name) from pg_replication_slots where slot_name like 'family_%' and not active",
		);
		await admin.unsafe("drop publication if exists family_pub");
		await admin.unsafe("drop table if exists family_cdc");
		await admin.close();
	});

	test("tests the connection and lists published tables", async () => {
		expect(await kind().test(base())).toBe("connected");
		const tables = await kind().explore(base(), "");
		expect(tables.map((t) => t.path)).toEqual(["public.family_cdc"]);
	});

	test("rejects a missing publication", async () => {
		await expect(
			kind().test(base({ publication: "nope" })),
		).rejects.toThrow("does not exist");
	});

	test("infers change log columns plus the table columns", async () => {
		const columns = await kind().infer(base(), { table: "public.family_cdc" });
		expect(columns.map((c) => c.name)).toEqual([
			"op",
			"lsn",
			"committed_at",
			"xid",
			"id",
			"name",
			"total",
			"shipped",
		]);
	});

	test("captures inserts, updates, deletes and truncates as a change log", async () => {
		const cfg = base();
		await resetState(kind(), cfg);
		const first = await kind().read(cfg, {
			limit: 100,
			cursor: null,
			incremental: true,
		});
		expect(first.rows).toEqual([]);
		await admin.unsafe(
			"insert into family_cdc values (1, 'a', 1.50, true), (2, 'b', 2, false)",
		);
		await admin.unsafe("update family_cdc set name = 'a2' where id = 1");
		await admin.unsafe("delete from family_cdc where id = 2");
		const second = await kind().read(cfg, {
			limit: 100,
			cursor: first.cursor,
			incremental: true,
		});
		expect(second.rows.map((r) => [r.op, r.id, r.name])).toEqual([
			["insert", 1, "a"],
			["insert", 2, "b"],
			["update", 1, "a2"],
			["delete", 2, null],
		]);
		expect(second.rows[0].total).toBe(1.5);
		expect(second.rows[0].shipped).toBe(true);
		expect(String(second.rows[0].lsn)).toMatch(/^[0-9A-F]+\/[0-9A-F]+$/);
		await admin.unsafe("truncate family_cdc");
		const third = await kind().read(cfg, {
			limit: 100,
			cursor: second.cursor,
			incremental: true,
		});
		expect(third.rows.slice(4).map((r) => r.op)).toEqual(["truncate"]);
	});

	test("sync appends only new changes and keeps a replayable cursor", async () => {
		process.env.FAMILY_CDC_PW = decodeURIComponent(parsed.password);
		const cfg = base({ slot: "family_slot_sync", password: "env:FAMILY_CDC_PW" });
		await resetState(kind(), cfg);
		const connector = createConnector({
			name: "pg changes",
			kind: "postgres-cdc",
			config: cfg,
		});
		if (!connector) throw new Error("connector missing");
		expect((await sync(connector)).rowCount).toBe(0);
		await admin.unsafe("insert into family_cdc values (10, 'x', 1, true)");
		expect((await sync(connector)).rowCount).toBe(1);
		expect((await sync(connector)).rowCount).toBe(1);
		await admin.unsafe("insert into family_cdc values (11, 'y', 1, true)");
		expect((await sync(connector)).rowCount).toBe(2);
		const cursor = await readState(kind(), cfg);
		const replay = await kind().read(base({ slot: cfg.slot }), { cursor, incremental: true, limit: 100 });
		expect(replay.rows.map((row) => [row.op, row.id, row.name])).toEqual([["insert", 10, "x"], ["insert", 11, "y"]]);
		expect(replay.cursor).toEqual(cursor);
		await resetState(kind(), cfg);
	});

	test("without a table filter every row carries json data", async () => {
		const cfg = base({ slot: "family_slot_all", table: "" });
		await resetState(kind(), cfg);
		await kind().read(cfg, { limit: 10, cursor: null, incremental: true });
		await admin.unsafe("insert into family_cdc values (20, 'z', 3, false)");
		const out = await kind().read(cfg, {
			limit: 100,
			cursor: null,
			incremental: true,
		});
		expect(out.rows).toHaveLength(1);
		expect(out.rows[0].table).toBe("family_cdc");
		expect(JSON.parse(String(out.rows[0].data)).name).toBe("z");
		await resetState(kind(), cfg);
	});

	test("a wrong password is reported", async () => {
		await expect(
			kind().test(base({ password: "wrong" })),
		).rejects.toThrow(/password|authentication/i);
	});
});
