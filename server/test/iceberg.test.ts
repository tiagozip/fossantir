import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { duckdb } from "../query/connections";
import {
	branches,
	files,
	flush,
	me,
	notifyTransactionCommit,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import iceberg from "../services/iceberg";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/iceberg/api${path}`);
	return (await iceberg.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	})) as Response;
};

const datasetRid = "ri.foundry.main.dataset.iceberg-test";
const commit = (
	csv: string,
	txn: string,
	type: "SNAPSHOT" | "APPEND",
	path = "data.csv",
) => {
	transactions.push({
		rid: txn,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type,
		startedAt: new Date().toISOString(),
		closedAt: new Date().toISOString(),
	});
	files.push({
		path,
		datasetRid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
};

const rows = async (path: string) =>
	(await duckdb(`select * from read_parquet('${path}') order by 1`)).rows;

test("tables materialize iceberg metadata, manifests and parquet", async () => {
	const stamp = new Date().toISOString();
	resources.push({
		rid: datasetRid,
		name: "iceberg-test",
		type: "dataset",
		parent: null,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	branches.push({
		id: "master",
		rid: "ri.foundry-catalog.main.branch.iceberg-test",
		datasetRid,
		parentBranchId: null,
		createdAt: stamp,
	});
	schemas.push({
		datasetRid,
		branchId: "master",
		fields: [
			{ name: "id", type: "LONG", nullable: true },
			{ name: "name", type: "STRING", nullable: true },
			{ name: "score", type: "DOUBLE", nullable: true },
		],
	});
	commit("id,name,score\n1,ada,9.5\n2,grace,\n", "txn-1", "SNAPSHOT");
	await flush();

	const created = await call("/tables", "POST", { datasetRid, name: "t" });
	expect(created.status).toBe(200);
	const table = await created.json();
	expect(table.rowCount).toBe(2);
	expect(table.snapshotCount).toBe(1);
	expect(existsSync(table.metadataLocation)).toBe(true);

	const metadata = await (await call(`/tables/${table.rid}/metadata`)).json();
	expect(metadata["format-version"]).toBe(2);
	expect(
		metadata.schemas[0].fields.map(
			(f: { name: string; id: number; type: string }) => [f.id, f.name, f.type],
		),
	).toEqual([
		[1, "id", "long"],
		[2, "name", "string"],
		[3, "score", "double"],
	]);
	const first = metadata.snapshots[0];
	expect(first.summary["total-records"]).toBe("2");
	const avro = readFileSync(first["manifest-list"]);
	expect(avro.subarray(0, 4)).toEqual(Buffer.from([0x4f, 0x62, 0x6a, 0x01]));
	expect(avro.toString("latin1")).toContain("manifest_path");
	const dataPath = `${table.location}/data`;
	const dataFiles = new Bun.Glob("*.parquet").scanSync(dataPath);
	const names = [...dataFiles];
	expect(names).toHaveLength(1);
	expect(await rows(`${dataPath}/${names[0]}`)).toEqual([
		["1", "ada", 9.5],
		["2", "grace", null],
	]);
	const parquetMeta = await duckdb(
		`select name, field_id from parquet_schema('${dataPath}/${names[0]}') where name in ('id','name','score') order by field_id`,
	);
	expect(parquetMeta.rows).toEqual([
		["id", "1"],
		["name", "2"],
		["score", "3"],
	]);

	commit("id,name,score,extra\n3,linus,1,x\n", "txn-2", "APPEND", "more.csv");
	schemas[schemas.length - 1].fields.push({
		name: "extra",
		type: "STRING",
		nullable: true,
	});
	notifyTransactionCommit(datasetRid);
	let refreshed = await (await call(`/tables/${table.rid}`)).json();
	for (const deadline = Date.now() + 45_000; refreshed.snapshotCount < 2 && Date.now() < deadline; ) {
		await new Promise((resolve) => setTimeout(resolve, 250));
		refreshed = await (await call(`/tables/${table.rid}`)).json();
	}
	expect(refreshed.snapshotCount).toBe(2);
	expect(refreshed.rowCount).toBe(3);
	const next = await (await call(`/tables/${table.rid}/metadata`)).json();
	expect(
		next["parent-snapshot-id"] ?? next.snapshots[1]["parent-snapshot-id"],
	).toBe(first["snapshot-id"]);
	expect(next["current-schema-id"]).toBe(1);
	expect(next.schemas[1].fields.map((f: { id: number }) => f.id)).toEqual([
		1, 2, 3, 4,
	]);
	expect(next["metadata-log"]).toHaveLength(1);
	
	const finalDataFiles = [...new Bun.Glob("*.parquet").scanSync(dataPath)];
	expect(finalDataFiles).toHaveLength(2);

	const missing = await call("/tables", "POST", { datasetRid: "nope" });
	expect(missing.status).toBe(404);

	const list = await (await call("/tables")).json();
	expect(list.values.map((v: { rid: string }) => v.rid)).toContain(table.rid);
	
	const config = await (await call("/v1/config")).json();
	expect(config.defaults).toBeDefined();
	const namespaces = await (await call("/v1/namespaces")).json();
	expect(namespaces.namespaces).toEqual([["default"]]);
	const catTables = await (await call("/v1/namespaces/default/tables")).json();
	expect(catTables.identifiers.map((i: { name: string }) => i.name)).toContain("t");
	const loaded = await (await call("/v1/namespaces/default/tables/t")).json();
	expect(loaded["metadata-location"]).toBeDefined();
	expect(loaded.metadata["format-version"]).toBe(2);

	expect((await call(`/tables/${table.rid}`, "DELETE")).status).toBe(204);
	expect(existsSync(table.location)).toBe(false);
	expect((await call(`/tables/${table.rid}`)).status).toBe(404);
}, 180_000);

test("tables without a source dataset store configuration only", async () => {
	const created = await (
		await call("/tables", "POST", { name: "bare" })
	).json();
	expect(created.rowCount).toBeUndefined();
	expect((await call(`/tables/${created.rid}/metadata`)).status).toBe(404);
	expect((await call(`/tables/${created.rid}/refresh`, "POST")).status).toBe(
		400,
	);
	await call(`/tables/${created.rid}`, "DELETE");
});
