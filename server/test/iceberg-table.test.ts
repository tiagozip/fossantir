import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { branches, files, flush, me, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const res = await dispatch(req, url, path);
	if (!res) throw new Error(`Unhandled ${path}`);
	return res;
};

test("iceberg table operations read real snapshots, select schemas and persist branch references", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const txnRid = crypto.randomUUID();
	const stamp = new Date().toISOString();
	resources.push({ rid, name: "iceberg-table-test", parent: null, type: "dataset", createdBy: me.id, createdAt: stamp, updatedAt: stamp });
	branches.push({ id: "master", rid: crypto.randomUUID(), datasetRid: rid, parentBranchId: null, createdAt: stamp });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "id", type: "LONG", nullable: false }] });
	transactions.push({ rid: txnRid, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: stamp, closedAt: stamp });
	files.push({ path: "data.csv", datasetRid: rid, transactionRid: txnRid, sizeBytes: 5, content: "id\n1\n" });
	await flush();
	const created = await call("/iceberg/api/tables", "POST", { datasetRid: rid });
	expect(created.status).toBe(200);
	const table = await created.json();
	const base = `/tables/api/tables/${table.rid}/iceberg`;
	try {
		const metadataResponse = await call(`/tables/api/tables/${table.rid}/iceberg/metadata`);
		expect(metadataResponse.status).toBe(200);
		expect(metadataResponse.headers.get("content-type")).toBe("application/octet-stream");
		const metadata = JSON.parse(await metadataResponse.text());
		const snapshotId = metadata["current-snapshot-id"];
		const history = await call(`/tables/api/tables/${table.rid}/iceberg/history`);
		expect(history.status).toBe(200);
		expect((await history.json()).history[0]["snapshot-id"]).toBe(snapshotId);
		const selectedSchemas = await call(`/tables/api/tables/${table.rid}/iceberg/schemas`, "POST", { schemaIds: [0] });
		expect(selectedSchemas.status).toBe(200);
		expect((await selectedSchemas.json()).schemas[0].fields[0].name).toBe("id");
		expect((await (await call(`${base}/schemas`, "POST", { schemaIds: [77] })).json()).schemas).toEqual([]);
		const snapshots = await call(`/tables/api/tables/${table.rid}/iceberg/snapshots`, "POST", { snapshotIds: [String(snapshotId)] });
		expect(snapshots.status).toBe(200);
		expect((await snapshots.json()).snapshots[0].summary["total-records"]).toBe("1");
		expect((await (await call(`${base}/snapshots`, "POST", { snapshotIds: [77] })).json()).snapshots).toEqual([]);
		const branch = await call(`/tables/api/tables/${table.rid}/iceberg/branches`, "POST", { branchName: "review", snapshotId });
		expect(branch.status).toBe(200);
		expect(await branch.json()).toEqual({ branchName: "review", snapshotId });
		const updated = JSON.parse(await (await call(`${base}/metadata`)).text());
		expect(updated.refs.review).toEqual({ type: "branch", "snapshot-id": snapshotId });
		expect(updated["current-snapshot-id"]).toBe(snapshotId);
		const persisted = await kvGet<{ record: { rid: string; metadataLocation: string }; state: { version: number } }[]>("iceberg", "tables");
		const saved = persisted?.find((entry) => entry.record.rid === table.rid);
		expect(saved?.state.version).toBe(2);
		expect(saved?.record.metadataLocation).toEndWith("/metadata/v2.metadata.json");
		expect((await call(`${base}/branches`, "POST", { branchName: "__proto__" })).status).toBe(400);
		expect((await call(`${base}/schemas`, "POST", { schemaIds: ["bad"] })).status).toBe(400);
		expect((await call(`${base}/snapshots`, "POST", { snapshotIds: {} })).status).toBe(400);
		expect((await (await call(`${base}/schemas`, "POST", [0])).json()).schemas[0].fields[0].name).toBe("id");
		expect((await call(`${base}/branches`, "POST", { branchName: "review" })).status).toBe(409);
		expect((await call(`${base}/branches`, "POST", { branchName: "missing", snapshotId: 77 })).status).toBe(404);
	} finally {
		expect((await call(`/iceberg/api/tables/${table.rid}`, "DELETE")).status).toBe(204);
	}
});
