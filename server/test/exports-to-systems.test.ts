import { afterAll, expect, test } from "bun:test";
import { pg } from "../db";
import { putCredential } from "../lib/credentials";
import { fallbackUser, userContext } from "../lib/current-user";
import { commitCsv, createDatasetAt, toCsv } from "../lib/dataset-write";
import { flush } from "../lib/store";
import syncService, { setSyncClock, tickSyncs } from "../services/sync-service";

let clock = Date.parse("2026-03-01T00:00:00Z");
setSyncClock(() => clock);
afterAll(() => setSyncClock(() => Date.now()));

const call = async (method: string, path: string, payload?: unknown, user = fallbackUser) => {
	const url = new URL(`http://localhost${path}`);
	const response = await userContext.run(user, () =>
		syncService.handle({ path, url, method, req: new Request(url, { method }), body: async () => payload ?? {} } as never),
	);
	expect(response).toBeDefined();
	return { status: response!.status, data: await response!.json() };
};

test("scheduled postgres export replaces external table snapshots and keeps existing rows on failure", async () => {
	const schema = `exp_${crypto.randomUUID().replaceAll("-", "")}`;
	const table = "shipments";
	const secret = `cred:exports/${schema}`;
	await putCredential("exports", schema, process.env.FOSSANTIR_PG);
	await pg.unsafe(`create schema ${schema}; create table ${schema}.${table} (id integer primary key, status text not null, note text)`);
	const datasetRid = createDatasetAt(`/${schema}`);
	const fields = [
		{ name: "id", type: "INTEGER", nullable: false },
		{ name: "status", type: "STRING", nullable: false },
		{ name: "note", type: "STRING", nullable: true },
	];
	const write = async (rows: unknown[][]) => {
		commitCsv(datasetRid, "master", "SNAPSHOT", toCsv(["id", "status", "note"], rows), fields);
		await flush();
	};
	await write([[1, "ready", "alpha"], [2, "Hold, \"A\"", null]]);
	const syncPath = `/foundry-sync/api/sync2/dataset/${encodeURIComponent(datasetRid)}/branch/master/target/warehouse/sync`;
	const runPath = `/foundry-sync/api/runner/dataset/${encodeURIComponent(datasetRid)}/branch/master/target/warehouse/run`;
	const externalTarget = { type: "postgres", connectionString: secret, schema, table };
	const configured = await call("PUT", syncPath, { schedule: { intervalSeconds: 60 }, externalTarget });
	expect(configured.status).toBe(200);
	clock += 60_000;
	const [first] = (await tickSyncs()).filter((job) => job.datasetRid === datasetRid);
	expect(first).toMatchObject({ status: "SUCCESS", trigger: "SCHEDULE", rowsCopied: 2, syncRecord: { tableName: `${schema}.${table}` } });
	expect(await pg.unsafe(`select id, status, note from ${schema}.${table} order by id`)).toEqual([
		{ id: 1, status: "ready", note: "alpha" },
		{ id: 2, status: "Hold, \"A\"", note: null },
	]);
	await write([[2, "shipped", "beta"], [3, "queued", "gamma"]]);
	clock += 60_000;
	const [second] = (await tickSyncs()).filter((job) => job.datasetRid === datasetRid);
	expect(second?.status).toBe("SUCCESS");
	expect(await pg.unsafe(`select id, status, note from ${schema}.${table} order by id`)).toEqual([
		{ id: 2, status: "shipped", note: "beta" },
		{ id: 3, status: "queued", note: "gamma" },
	]);
	await write([[2, "duplicate", "x"], [2, "duplicate", "y"]]);
	const failed = await call("POST", runPath);
	expect(failed.data.status).toBe("FAILURE");
	expect(failed.data.errorMessage).toBe("could not replace PostgreSQL target snapshot");
	expect(await pg.unsafe(`select id, status, note from ${schema}.${table} order by id`)).toEqual([
		{ id: 2, status: "shipped", note: "beta" },
		{ id: 3, status: "queued", note: "gamma" },
	]);
});

test("external exports reject non-admins, plain connection strings and unsafe identifiers", async () => {
	const datasetRid = "ri.foundry.main.dataset.airports";
	const syncPath = `/foundry-sync/api/sync2/dataset/${encodeURIComponent(datasetRid)}/branch/master/target/warehouse/sync`;
	const base = { type: "postgres", connectionString: "cred:exports/x", schema: "public", table: "airports" };
	const member = { ...fallbackUser, id: "00000000-0000-4000-8000-000000000099", isAdmin: false, roles: [] };
	expect((await call("PUT", syncPath, { externalTarget: base }, member)).status).toBe(403);
	expect((await call("PUT", syncPath, { externalTarget: { ...base, connectionString: "postgres://u:p@localhost/db" } })).status).toBe(400);
	expect((await call("PUT", syncPath, { externalTarget: { ...base, table: "airports;drop table x" } })).status).toBe(400);
	expect((await call("PUT", syncPath, { mode: "INCREMENTAL", externalTarget: base })).status).toBe(400);
});
