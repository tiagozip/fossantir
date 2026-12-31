import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { registerExtraSeed } from "../lib/seed-extra";
import { flush, transactions } from "../lib/store";

beforeAll(async () => { await loadServices(); registerExtraSeed(); });

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const objectTypeRid = "ri.ontology.main.object-type.orders";
const ontologyRid = "ri.ontology.main.ontology.fossantir";

test("storage migration previews index work and persists default per ontology", async () => {
	const initial = await call("GET", `/maintenance/get-default-ontology-storage-system/${ontologyRid}`);
	await call("POST", "/maintenance/update-default-ontology-storage-system", { ontologyRid, storageSystem: "alpha" });
	expect(await call("GET", `/maintenance/get-default-ontology-storage-system/${ontologyRid}`)).toBe("alpha");
	const preview = await call("POST", "/maintenance/migrate-ontology-storage-system/dry-run", { ontologyRid, storageSystem: "beta" });
	expect(preview.dryRun).toBe(true);
	expect(preview.changes.find((change: { objectTypeRid: string }) => change.objectTypeRid === objectTypeRid)?.to).toBe("beta");
	expect(await call("GET", `/maintenance/get-default-ontology-storage-system/${ontologyRid}`)).toBe("alpha");
	const migration = await call("POST", "/maintenance/migrate-ontology-storage-system", { ontologyRid, storageSystem: "beta" });
	expect(migration.changes.length).toBeGreaterThan(0);
	expect(await call("GET", `/maintenance/get-default-ontology-storage-system/${ontologyRid}`)).toBe("beta");
	const moved = await call("POST", "/maintenance/migrate-storage-system", { objectTypeRid, storageSystem: "gamma" });
	expect(moved.changes[0].to).toBe("gamma");
	const { diagnostic: packet } = await call("POST", "/maintenance/debug-packet", { objectTypeRid });
	expect(packet.storageSystem).toBe("gamma");
	expect(packet.datasetRid).toBe("ri.foundry.main.dataset.orders");
	expect(packet.indexedKeys).toBeGreaterThan(0);
	expect(initial).toBeDefined();
});

test("reindex and replay derive statistics from seeded dataset; abort only scoped open transactions", async () => {
	const rebuilt = await call("POST", "/maintenance/rebuild-changelog", { objectTypeRid });
	expect(rebuilt.status.rowsRead).toBeGreaterThan(0);
	const replaced = await call("POST", "/maintenance/replace-pipeline", { objectTypeRid });
	expect(replaced.status.objectsIndexed).toBeGreaterThan(0);
	const rid = `ri.foundry.main.transaction.maintenance-${crypto.randomUUID()}`;
	transactions.push({ rid, datasetRid: "ri.foundry.main.dataset.orders", branchId: "master", status: "OPEN", type: "APPEND", startedAt: new Date().toISOString(), closedAt: null });
	await flush();
	const aborted = await call("POST", "/maintenance/abort-transactions", { objectTypeRid });
	expect(aborted.abortedTransactionRids).toContain(rid);
	expect(transactions.find((txn) => txn.rid === rid)?.status).toBe("ABORTED");
	expect(transactions.some((txn) => txn.datasetRid === "ri.foundry.main.dataset.orders" && txn.status === "COMMITTED")).toBe(true);
	const { diagnostic: packet } = await call("POST", "/maintenance/debug-packet", { objectTypeRid });
	expect(packet.transactions.find((txn: { rid: string }) => txn.rid === rid).status).toBe("ABORTED");
});

test("cancel-scroll invalidates an actual funnel snapshot", async () => {
	const url = new URL("http://localhost/objects-data-funnel/api/view/snapshot");
	const created = await dispatch(new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ objectTypes: [{ rid: objectTypeRid }] }) }), url, url.pathname);
	expect(created?.status).toBe(200);
	if (!created) throw new Error("snapshot not handled");
	const { snapshotId } = await created.json();
	expect((await call("POST", "/maintenance/cancel-scroll", { scrollId: snapshotId })).canceled).toBe(true);
	expect((await call("POST", "/maintenance/cancel-scroll", { scrollId: snapshotId })).canceled).toBe(false);
	const readUrl = new URL("http://localhost/objects-data-funnel/api/view/currentV4");
	const invalidated = await dispatch(new Request(readUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ snapshotId }) }), readUrl, readUrl.pathname);
	expect(invalidated?.status).toBe(404);
	expect(await invalidated?.json()).toMatchObject({ errorName: "ViewService:SnapshotNotFound" });
});
