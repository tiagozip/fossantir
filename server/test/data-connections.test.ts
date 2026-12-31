import { expect, test } from "bun:test";
import { migrate, pg } from "../db";
import { registerKind } from "../lib/connectors";
import { files, flush, resources, transactions } from "../lib/store";
import service from "../services/data-connections";
import { registerExtract } from "../services/magritte-coordinator";

await migrate();
const tag = crypto.randomUUID();
const call = async (path: string, method = "POST", input: unknown = {}, status = 200) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await service.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(status);
	return status === 204 ? null : response.json();
};

test("data connections reuse persisted sources and execute existing extract syncs", async () => {
	const before = await call("/data-connections/available-sources", "GET");
	registerKind({ id: tag, name: "test source", description: "local rows", configFields: [], pull: async () => [{ value: 7 }] });
	const available = await call("/data-connections/available-sources", "GET");
	expect(available.availableSources.length).toBe(before.availableSources.length + 1);
	expect(available.availableSources).toContainEqual({ type: tag, name: "test source", description: "local rows" });
	const root = resources.find((resource) => resource.rid === "ri.compass.main.folder.0");
	if (!root) throw new Error("missing root folder");
	const originalRid = root.rid;
	root.rid = `ri.compass.main.folder.${tag}`;
	try {
		expect((await call("/data-connections/default-namespace", "GET")).namespaceRid).toBe(root.rid);
	} finally {
		root.rid = originalRid;
	}
	const first = await call("/data-connections/source", "PUT", { name: "first", sourceType: tag, config: { rows: [{ value: 7 }] } });
	const second = await call("/data-connections/source", "PUT", { name: "second", sourceType: tag });
	expect(first.sourceId).not.toBe(second.sourceId);
	const sourceId = first.sourceId;
	await call(`/data-connections/source/${sourceId}`, "PUT", { name: "updated", description: "edited", config: { rows: [{ value: 9 }] } });
	const found = await call("/data-connections/source", "POST", { sourceIds: [sourceId] });
	expect(found.sources).toHaveLength(1);
	expect(found.sources[0]).toMatchObject({ name: "updated", description: "edited", nativeMagritteSource: { config: { rows: [{ value: 9 }] } } });
	const stored = await pg`select value from kv where namespace = 'magritte-coordinator' and key = 'sources'`;
	expect(stored[0].value.find((source: { rid: string }) => source.rid === sourceId).name).toBe("updated");
	const listed = await call("/data-connections/source/list", "POST", { sourceIds: [sourceId, second.sourceId], pageSize: 1 });
	expect(listed.sources).toHaveLength(1);
	expect(listed.nextPageToken).toBe("1");
	const next = await call("/data-connections/source/list", "POST", { sourceIds: [sourceId, second.sourceId], pageSize: 1, pageToken: listed.nextPageToken });
	expect(next.sources[0].sourceId).toBe(second.sourceId);
	const syncId = `ri.magritte.main.extract.${tag}`;
	const datasetRid = `ri.foundry.main.dataset.${tag}`;
	registerExtract({ rid: syncId, name: "local sync", sourceRid: sourceId, datasetRid, tableName: "rows", createdAt: new Date().toISOString(), runner: { kind: "inline-rows", config: { rows: [{ value: 9 }] }, mode: "snapshot" } });
	const sync = await call("/data-connections/sync", "POST", { syncIds: [syncId] });
	expect(sync.syncs).toHaveLength(1);
	expect(sync.syncs[0]).toMatchObject({ sourceId, datasetRid, status: "PENDING" });
	const actions = await call("/data-connections/sync/actions", "POST", { syncIds: [syncId], action: "RUN" });
	expect(actions.results[0]).toMatchObject({ status: "SUCCEEDED", rowCount: 1 });
	expect(transactions.some((transaction) => transaction.rid === actions.results[0].transactionRid)).toBe(true);
	expect(files.find((file) => file.datasetRid === datasetRid)?.content).toContain("9");
	const syncs = await call("/data-connections/sync/list", "POST", { syncIds: [syncId] });
	expect(syncs.syncs[0]).toMatchObject({ syncId, status: "SUCCEEDED", lastRun: { rowCount: 1 } });
	await call(`/data-connections/source/${sourceId}`, "DELETE", undefined, 204);
	expect((await call("/data-connections/source", "POST", { sourceIds: [sourceId] })).sources).toEqual([]);
	await call(`/data-connections/source/${second.sourceId}`, "DELETE", undefined, 204);
	await flush();
});
