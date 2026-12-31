import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { SQL } from "bun";
import { columnStatsOf, previewRows, rowCountOf } from "../lib/dataset-rows";
import { registerVirtualDataset } from "../lib/sources";
import { type Connection, connections, schemaOf } from "../lib/store";
import { resolveSecret } from "../query/connections";
import { engineOfPlan, execute } from "../query/executor";
import {
	describeTable,
	listSchemas,
	listTables,
	testConnection,
} from "../query/introspect";
import { col, lit } from "../query/plan";
import { login, startServer } from "./auth-server";

const dir = mkdtempSync(join(tmpdir(), "fossantir-connections-"));
const parent = "ri.compass.main.folder.home";
const pgUrl = new URL(
	process.env.FOSSANTIR_PG ??
		"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_test",
);
const pgPassword = pgUrl.password;
pgUrl.password = "";
process.env.FOSSANTIR_TEST_CONN_PG_PASSWORD = pgPassword;

const make = (
	name: string,
	type: Connection["type"],
	config: Record<string, unknown>,
	secretRef: string | null = null,
): Connection => {
	const connection = {
		rid: `ri.magritte..source.${name}`,
		name,
		type,
		config,
		secretRef,
	};
	connections.push(connection);
	return connection;
};

const scanned = async (
	datasetRid: string,
	where?: Parameters<typeof execute>[0],
) =>
	execute(
		where ?? {
			kind: "sort",
			input: { kind: "scan", dataset: datasetRid },
			keys: [{ expr: col("id") }],
		},
	);

const admin = new SQL(process.env.FOSSANTIR_PG as string);

beforeAll(async () => {
	await admin.unsafe("drop schema if exists conn_test cascade");
	await admin.unsafe("create schema conn_test");
	await admin.unsafe(
		"create table conn_test.people (id integer primary key, name text not null, score double precision, active boolean, joined timestamp, big bigint)",
	);
	await admin.unsafe(
		"insert into conn_test.people values (1, 'ada', 9.5, true, '2024-01-02 03:04:05', 9007199254740993), (2, 'grace', null, false, null, 2), (3, 'linus', 7.25, true, '2024-03-04 00:00:00', 3)",
	);
	await admin.unsafe(
		"create view conn_test.active_people as select id, name from conn_test.people where active",
	);
});

afterAll(async () => {
	await admin.unsafe("drop schema if exists conn_test cascade");
	await admin.close();
	rmSync(dir, { recursive: true, force: true });
});

test("env secret refs resolve and unknown schemes throw", () => {
	process.env.FOSSANTIR_TEST_CONN_SECRET = "hunter2\n";
	expect(resolveSecret("env:FOSSANTIR_TEST_CONN_SECRET")).toBe("hunter2");
	expect(() => resolveSecret("plain-text")).toThrow();
	expect(() => resolveSecret("file:../etc/passwd")).toThrow();
});

test("postgres runner tests, browses and queries through a secret reference", async () => {
	const connection = make(
		"pg-test",
		"postgres",
		{ url: pgUrl.toString() },
		"env:FOSSANTIR_TEST_CONN_PG_PASSWORD",
	);
	const health = await testConnection(connection);
	expect(health.ok).toBe(true);
	expect(health.version).toContain("PostgreSQL");
	expect(await listSchemas(connection)).toContain("conn_test");
	const tables = await listTables(connection, "conn_test");
	expect(tables.map((t) => `${t.name}:${t.kind}`)).toEqual([
		"active_people:view",
		"people:table",
	]);
	const fields = await describeTable(connection, "conn_test.people");
	expect(fields).toEqual([
		{ name: "id", type: "INTEGER", nullable: false },
		{ name: "name", type: "STRING", nullable: false },
		{ name: "score", type: "DOUBLE", nullable: true },
		{ name: "active", type: "BOOLEAN", nullable: true },
		{ name: "joined", type: "TIMESTAMP", nullable: true },
		{ name: "big", type: "LONG", nullable: true },
	]);
	await registerVirtualDataset({
		connection,
		table: "conn_test.people",
		datasetRid: "ri.foundry.main.dataset.pg-people",
		name: "pg-people",
		parent,
	});
	const all = await scanned("ri.foundry.main.dataset.pg-people");
	expect(all.engine).toBe("pg-test");
	expect(all.rows.map((row) => row[1])).toEqual(["ada", "grace", "linus"]);
	expect(all.rows[0][4]).toBe("2024-01-02 03:04:05");
	expect(all.rows[0][5]).toBe("9007199254740993");
	const filtered = await scanned("ri.foundry.main.dataset.pg-people", {
		kind: "filter",
		input: { kind: "scan", dataset: "ri.foundry.main.dataset.pg-people" },
		where: { op: "gt", left: col("score"), right: lit(8) },
	});
	expect(filtered.rows.map((row) => row[1])).toEqual(["ada"]);
});

test("postgres test reports a bad password without throwing", async () => {
	const connection = make(
		"pg-bad",
		"postgres",
		{ url: pgUrl.toString() },
		"env:FOSSANTIR_TEST_CONN_SECRET",
	);
	const health = await testConnection(connection);
	expect(health.ok).toBe(false);
	expect(health.error).toBeTruthy();
});

test("sqlite runner browses a temp file and filters in the source", async () => {
	const path = join(dir, "shop.sqlite");
	const db = new Database(path);
	db.run(
		"create table items (id integer primary key, label text not null, price real, made datetime, ok boolean)",
	);
	db.run(
		"insert into items values (1, 'bolt', 0.5, '2024-05-06 07:08:09', 1), (2, 'nut', 0.25, null, 0), (3, 'gear', 12, '2024-06-01 00:00:00', 1)",
	);
	db.run("create view cheap as select id, label from items where price < 1");
	db.close();
	const connection = make("sqlite-test", "sqlite", { path });
	expect((await testConnection(connection)).ok).toBe(true);
	expect(await listSchemas(connection)).toEqual(["main"]);
	expect(
		(await listTables(connection)).map((t) => `${t.name}:${t.kind}`),
	).toEqual(["cheap:view", "items:table"]);
	expect(await describeTable(connection, "items")).toEqual([
		{ name: "id", type: "LONG", nullable: true },
		{ name: "label", type: "STRING", nullable: false },
		{ name: "price", type: "DOUBLE", nullable: true },
		{ name: "made", type: "TIMESTAMP", nullable: true },
		{ name: "ok", type: "BOOLEAN", nullable: true },
	]);
	await registerVirtualDataset({
		connection,
		table: "main.items",
		datasetRid: "ri.foundry.main.dataset.sqlite-items",
		name: "sqlite-items",
		parent,
	});
	const dataset = "ri.foundry.main.dataset.sqlite-items";
	const result = await scanned(dataset, {
		kind: "filter",
		input: { kind: "scan", dataset },
		where: {
			op: "and",
			args: [
				{ op: "contains", arg: col("label"), value: "O" },
				{ op: "lt", left: col("price"), right: lit(1) },
			],
		},
	});
	expect(result.rows).toEqual([[1, "bolt", 0.5, "2024-05-06 07:08:09", 1]]);
	const regex = await scanned(dataset, {
		kind: "filter",
		input: { kind: "scan", dataset },
		where: { op: "regex", arg: col("label"), pattern: "^(B|G)", ignoreCase: true },
	});
	expect(regex.rows.map((row) => row[1])).toEqual(["bolt", "gear"]);
	const buckets = await execute({
		kind: "sort",
		input: {
			kind: "aggregate",
			input: { kind: "scan", dataset },
			groupBy: [
				{
					name: "tokyo_day",
					expr: { op: "timeBucket", arg: col("made"), unit: "day", tz: "Asia/Tokyo" },
				},
				{
					name: "tokyo_hour",
					expr: { op: "timePart", arg: col("made"), part: "hourOfDay", tz: "Asia/Tokyo" },
				},
			],
			metrics: [{ name: "n", fn: "count" }],
		},
		keys: [{ expr: col("tokyo_day") }],
	});
	expect(buckets.rows).toEqual([
		[null, null, 1],
		[Date.UTC(2024, 4, 5, 15), 16, 1],
		[Date.UTC(2024, 5, 0, 15), 9, 1],
	]);
	expect((await testConnection(make("sqlite-missing", "sqlite", { path: join(dir, "nope.sqlite") }))).ok).toBe(false);
});

test("planner stages joins across local DuckDB and SQLite virtual datasets", async () => {
	const path = join(dir, "mixed.sqlite");
	const db = new Database(path);
	db.run("create table tags (id integer, tag text)");
	db.run("insert into tags values (1, 'fast'), (2, 'slow'), (99, 'orphan')");
	db.close();
	const connection = make("mixed-sqlite", "sqlite", { path });
	await registerVirtualDataset({
		connection,
		table: "main.tags",
		datasetRid: "ri.foundry.main.dataset.mixed-sqlite-tags",
		name: "mixed-sqlite-tags",
		parent,
	});
	const plan = {
		kind: "sort",
		keys: [{ expr: col("origin") }],
		input: {
			kind: "join",
			left: {
				kind: "project",
				input: { kind: "scan", dataset: "ri.foundry.main.dataset.flights" },
				columns: [
					{ name: "id", expr: col("flight_id") },
					{ name: "origin", expr: col("origin") },
				],
			},
			right: { kind: "scan", dataset: "ri.foundry.main.dataset.mixed-sqlite-tags" },
			on: [["id", "id"]],
			type: "inner",
		},
	} as const;
	expect(engineOfPlan(plan)).toBeUndefined();
	const result = await execute(plan);
	expect(result.engine).toBe("duckdb-join");
	expect(result.rows).toEqual([
		["1", "JFK", "1", "fast"],
		["2", "SFO", "2", "slow"],
	]);
});

test("duckdb runner opens a database file read only", async () => {
	const path = join(dir, "metrics.duckdb");
	const instance = await DuckDBInstance.create(path);
	const writer = await instance.connect();
	await writer.run("create schema sales");
	await writer.run(
		"create table sales.orders (id integer, region varchar, total decimal(10,2), placed timestamp)",
	);
	await writer.run(
		"insert into sales.orders values (1, 'eu', 10.50, '2024-01-01 10:00:00'), (2, 'us', 20.00, null), (3, 'eu', 5.25, '2024-01-03 00:00:00')",
	);
	writer.closeSync();
	instance.closeSync();
	const connection = make("duck-test", "duckdb", { path });
	expect((await testConnection(connection)).version).toContain("duckdb");
	expect(await listSchemas(connection)).toEqual(["main", "sales"]);
	expect((await listTables(connection, "sales")).map((t) => t.name)).toEqual([
		"orders",
	]);
	expect(
		(await describeTable(connection, "sales.orders")).map((f) => f.type),
	).toEqual(["INTEGER", "STRING", "DECIMAL", "TIMESTAMP"]);
	await registerVirtualDataset({
		connection,
		table: "sales.orders",
		datasetRid: "ri.foundry.main.dataset.duck-orders",
		name: "duck-orders",
		parent,
	});
	const grouped = await execute({
		kind: "sort",
		keys: [{ expr: col("region") }],
		input: {
			kind: "aggregate",
			input: { kind: "scan", dataset: "ri.foundry.main.dataset.duck-orders" },
			groupBy: [{ name: "region", expr: col("region") }],
			metrics: [
				{ name: "n", fn: "count" },
				{ name: "total", fn: "sum", expr: col("total") },
			],
		},
	});
	expect(
		grouped.rows.map((row) => [row[0], Number(row[1]), Number(row[2])]),
	).toEqual([
		["eu", 2, 15.75],
		["us", 1, 20],
	]);
});

test("files runner reads parquet and csv globs under its root", async () => {
	const root = join(dir, "lake");
	mkdirSync(join(root, "events"), { recursive: true });
	writeFileSync(
		join(root, "people.csv"),
		"id,name,score\n1,ada,9.5\n2,grace,\n3,linus,7.25\n",
	);
	const instance = await DuckDBInstance.create(":memory:");
	const writer = await instance.connect();
	for (const [file, rows] of [
		["a", "(1, 'x')"],
		["b", "(2, 'y'), (3, 'z')"],
	])
		await writer.run(
			`copy (select * from (values ${rows}) t(id, tag)) to '${join(root, "events", `${file}.parquet`)}' (format parquet)`,
		);
	writer.closeSync();
	instance.closeSync();
	const connection = make("files-test", "files", { root });
	const health = await testConnection(connection);
	expect(health.ok).toBe(true);
	expect(health.version).toContain("3 files");
	expect((await listTables(connection)).map((t) => t.name)).toEqual([
		"events/a.parquet",
		"events/b.parquet",
		"people.csv",
	]);
	expect(await describeTable(connection, "people.csv")).toEqual([
		{ name: "id", type: "LONG", nullable: true },
		{ name: "name", type: "STRING", nullable: true },
		{ name: "score", type: "DOUBLE", nullable: true },
	]);
	await expect(describeTable(connection, "../outside.csv")).rejects.toThrow(
		"leaves the connection root",
	);
	await expect(describeTable(connection, "notes.txt")).rejects.toThrow(
		"unsupported file type",
	);
	await registerVirtualDataset({
		connection,
		table: "events/*.parquet",
		datasetRid: "ri.foundry.main.dataset.files-events",
		name: "events",
		parent,
	});
	await registerVirtualDataset({
		connection,
		table: "people.csv",
		datasetRid: "ri.foundry.main.dataset.files-people",
		name: "people",
		parent,
	});
	expect(
		schemaOf("ri.foundry.main.dataset.files-events")?.fields.map((f) => f.name),
	).toEqual(["id", "tag"]);
	const events = await scanned("ri.foundry.main.dataset.files-events");
	expect(events.rows.map((row) => row[1])).toEqual(["x", "y", "z"]);
	const people = await scanned("ri.foundry.main.dataset.files-people", {
		kind: "filter",
		input: { kind: "scan", dataset: "ri.foundry.main.dataset.files-people" },
		where: { op: "isNull", arg: col("score") },
	});
	expect(people.rows.map((row) => row[1])).toEqual(["grace"]);
});

test("files runner registers a glob that mixes extensions", async () => {
	const root = join(dir, "mixed-lake");
	mkdirSync(join(root, "exports"), { recursive: true });
	writeFileSync(join(root, "exports", "a.csv"), "id,name\n1,csv\n");
	writeFileSync(join(root, "exports", "b.jsonl"), '{"id":2,"name":"json"}\n');
	const connection = make("files-mixed", "files", { root });
	await registerVirtualDataset({
		connection,
		table: "exports/*.*",
		datasetRid: "ri.foundry.main.dataset.files-mixed",
		name: "mixed",
		parent,
	});
	const rows = await scanned("ri.foundry.main.dataset.files-mixed");
	expect(rows.rows).toEqual([
		["1", "csv"],
		["2", "json"],
	]);
});

test("the connections api registers a sqlite table as a virtual dataset", async () => {
	const path = join(dir, "api.sqlite");
	const db = new Database(path);
	db.run("create table notes (id integer primary key, body text)");
	db.run("insert into notes values (1, 'first'), (2, 'second')");
	db.close();
	const server = await startServer("fossantir_conn_http", {
		FOSSANTIR_ADMIN_USERNAME: "connections",
		FOSSANTIR_ADMIN_PASSWORD: "connections password",
	});
	try {
		const { cookie } = await login(
			server.origin,
			"connections",
			"connections password",
		);
		const call = async (path: string, method = "GET", body?: unknown) => {
			const response = await fetch(
				`${server.origin}/fossantir/api/connections${path}`,
				{
					method,
					headers: { cookie, "content-type": "application/json" },
					body: body === undefined ? undefined : JSON.stringify(body),
				},
			);
			return { status: response.status, body: await response.json() };
		};
		expect(
			(await fetch(`${server.origin}/fossantir/api/connections`)).status,
		).toBe(401);
		expect(
			(
				await call("", "POST", {
					name: "pw",
					type: "postgres",
					config: { url: "postgres://u:secret@h/db" },
				})
			).status,
		).toBe(400);
		expect(
			(
				await call("", "POST", {
					name: "pw",
					type: "postgres",
					config: { url: "postgres://u@h/db" },
					secretRef: "hunter2",
				})
			).status,
		).toBe(400);
		const created = await call("", "POST", {
			name: "Notes DB",
			type: "sqlite",
			config: { path },
		});
		expect(created.status).toBe(201);
		const rid = encodeURIComponent(created.body.rid);
		expect(
			(
				await call("", "POST", {
					name: "Notes DB",
					type: "sqlite",
					config: { path },
				})
			).status,
		).toBe(409);
		expect((await call(`/${rid}/test`, "POST")).body.ok).toBe(true);
		expect((await call(`/${rid}/tables`)).body[0].name).toBe("notes");
		expect(
			(await call(`/${rid}/columns?table=notes`)).body.map(
				(f: { name: string }) => f.name,
			),
		).toEqual(["id", "body"]);
		const folders = (await call("/folders")).body;
		expect(folders.length).toBeGreaterThan(0);
		const registered = await call(`/${rid}/register`, "POST", {
			parent: folders[0].rid,
			tables: [{ table: "notes", name: "notes-virtual" }],
		});
		expect(registered.status).toBe(201);
		const datasetRid = registered.body[0].datasetRid;
		expect(
			(
				await call(`/${rid}/register`, "POST", {
					parent: folders[0].rid,
					tables: [{ table: "notes", name: "notes-virtual" }],
				})
			).status,
		).toBe(409);
		const queryRegistered = await call(`/${rid}/register`, "POST", {
			parent: folders[0].rid,
			tables: [
				{
					query: "select id, body from notes where id = 2",
					name: "notes-query",
				},
			],
		});
		expect(queryRegistered.status).toBe(201);
		const queryDatasetRid = queryRegistered.body[0].datasetRid;
		const preview = await fetch(
			`${server.origin}/contour/api/dataset-preview/v2/${datasetRid}/branches/master/async`,
			{ headers: { cookie } },
		);
		const rows = (await preview.json()).success.rows;
		expect(rows).toEqual([
			[1, "first"],
			[2, "second"],
		]);
		const queryPreview = await fetch(
			`${server.origin}/contour/api/dataset-preview/v2/${queryDatasetRid}/branches/master/async`,
			{ headers: { cookie } },
		);
		const queryRows = (await queryPreview.json()).success.rows;
		expect(queryRows).toHaveLength(1);
		expect(String(queryRows[0][0])).toBe("2");
		expect(queryRows[0][1]).toBe("second");
		const sql = await fetch(
			`${server.origin}/foundry-sql-server/api/queries/results`,
			{
				method: "POST",
				headers: { cookie, "content-type": "application/json" },
				body: JSON.stringify({
					query: `SELECT count(*) AS n FROM "/Foundry/Home/notes-virtual"`,
				}),
			},
		);
		expect((await sql.json()).rows).toEqual([[2]]);
		expect(folders[0].path).toBe("/Foundry/Home");
		expect((await call(`/${rid}`, "DELETE")).status).toBe(409);
		expect((await call(`/${rid}`)).body.datasets).toBe(2);

		const createdAdmin = await fetch(
			`${server.origin}/fossantir/api/admin/users`,
			{
				method: "POST",
				headers: { cookie, "content-type": "application/json" },
				body: JSON.stringify({
					username: "subadmin",
					password: "subadmin password 1",
					isAdmin: true,
				}),
			},
		).then((r) => r.json());
		const allowedDir = join(dir, "allowed-subadmin");
		mkdirSync(allowedDir, { recursive: true });
		const allowedDb = join(allowedDir, "ok.sqlite");
		const subDb = new Database(allowedDb);
		subDb.run("create table t (id integer)");
		subDb.close();
		const limitRes = await fetch(
			`${server.origin}/fossantir/api/admin/users/${createdAdmin.id}/connection-paths`,
			{
				method: "PUT",
				headers: { cookie, "content-type": "application/json" },
				body: JSON.stringify({ allowedPrefixes: [allowedDir] }),
			},
		);
		expect(limitRes.status).toBe(200);
		expect(await limitRes.json()).toEqual({
			userId: createdAdmin.id,
			allowedPrefixes: [allowedDir],
		});
		const subLogin = await login(
			server.origin,
			"subadmin",
			"subadmin password 1",
		);
		const subCall = async (subPath: string, method = "GET", body?: unknown) => {
			const response = await fetch(
				`${server.origin}/fossantir/api/connections${subPath}`,
				{
					method,
					headers: {
						cookie: subLogin.cookie,
						"content-type": "application/json",
					},
					body: body === undefined ? undefined : JSON.stringify(body),
				},
			);
			return { status: response.status, body: await response.json() };
		};
		expect(
			(
				await subCall("", "POST", {
					name: "Blocked SQLite",
					type: "sqlite",
					config: { path },
				})
			).status,
		).toBe(403);
		expect(
			(
				await subCall("", "POST", {
					name: "Blocked DuckDB",
					type: "duckdb",
					config: { path: join(dir, "metrics.duckdb") },
				})
			).status,
		).toBe(403);
		expect(
			(
				await subCall("", "POST", {
					name: "Blocked Files",
					type: "files",
					config: { root: dir },
				})
			).status,
		).toBe(403);
		expect((await subCall(`/${rid}/tables`)).status).toBe(403);
		expect(
			(
				await subCall("", "POST", {
					name: "Allowed SQLite",
					type: "sqlite",
					config: { path: allowedDb },
				})
			).status,
		).toBe(201);
	} finally {
		await server.stop();
		const cleanup = new SQL(process.env.FOSSANTIR_PG as string);
		await cleanup.unsafe(
			"drop database if exists fossantir_conn_http with (force)",
		);
		await cleanup.close();
	}
}, 180_000);

test("virtual datasets report real row counts, previews and column stats", async () => {
	const rid = "ri.foundry.main.dataset.pg-people";
	expect(await rowCountOf(rid)).toBe(3);
	const preview = await previewRows(rid, 2);
	expect(preview.columns).toEqual([
		"id",
		"name",
		"score",
		"active",
		"joined",
		"big",
	]);
	expect(preview.rows.length).toBe(2);
	const stats = await columnStatsOf(rid, schemaOf(rid)?.fields ?? []);
	expect(stats.rowCount).toBe(3);
	const score = stats.columnStats.score.numericColumnStats as Record<
		string,
		number
	>;
	expect(score.nullCount).toBe(1);
	expect(score.min).toBe(7.25);
	expect(score.max).toBe(9.5);
	expect(score.mean).toBeCloseTo(8.375);
	const name = stats.columnStats.name.stringColumnStats as Record<
		string,
		number
	>;
	expect(name.uniqueCount).toBe(3);
});
