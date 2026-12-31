import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const base = "/foundry-catalog/api";
const rid = `ri.foundry.main.dataset.internal-catalog-${crypto.randomUUID()}`;
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: input === undefined ? undefined : JSON.stringify(input),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("InternalCatalogService batch branch, view start, transaction and filesystem queries", async () => {
	await call("POST", "/catalog/datasets", { datasetRid: rid, name: "Internal catalog test" });
	expect((await call("POST", "/catalog/batch/view-start-transactions2", [{ datasetRid: rid, ref: "master" }])).entries).toEqual([]);
	const snapshot = await call("POST", `/catalog/datasets/${rid}/transactions`, { type: "SNAPSHOT" });
	expect((await call("POST", "/catalog/batch/view-start-transactions2", [{ datasetRid: rid, ref: snapshot.rid }])).entries).toEqual([]);
	await call("POST", `/catalog/datasets/${rid}/transactions/${snapshot.rid}/commit`);
	const append = await call("POST", `/catalog/datasets/${rid}/transactions`, { type: "APPEND" });
	await call("POST", `/catalog/datasets/${rid}/transactions/${append.rid}/commit`);
	expect((await call("POST", "/catalog/batch/branches2", [{ datasetRid: rid, branchId: "master" }])).entries[0].value.transactionRid).toBe(append.rid);
	expect((await call("POST", "/catalog/batch/branches2", [{ datasetRid: rid, branchId: "missing" }])).entries).toEqual([]);
	expect((await call("POST", "/catalog/batch/branches2", [
		{ datasetRid: rid, branchId: "missing" },
		{ datasetRid: rid, branchId: "master" },
	])).entries.map((entry: { key: { branchId: string } }) => entry.key.branchId)).toEqual(["master"]);
	expect((await call("POST", "/catalog/batch/view-start-transactions2", [{ datasetRid: rid, ref: "missing" }])).entries).toEqual([]);
	expect((await call("POST", "/catalog/batch/view-start-transactions2", [{ datasetRid: rid, ref: "master" }])).entries[0].value.rid).toBe(snapshot.rid);
	const replacement = await call("POST", `/catalog/datasets/${rid}/transactions`, { type: "SNAPSHOT" });
	await call("POST", `/catalog/datasets/${rid}/transactions/${replacement.rid}/commit`);
	expect((await call("POST", "/catalog/batch/view-start-transactions2", [{ datasetRid: rid, ref: "master" }])).entries[0].value.rid).toBe(replacement.rid);
	expect((await call("POST", "/catalog/batch/transactions2", [{ datasetRid: rid, ref: append.rid }])).entries[0].value.rid).toBe(append.rid);
	expect((await call("POST", "/catalog/batch/view-start-transactions2", [{ datasetRid: rid, ref: append.rid }])).entries[0].value.rid).toBe(snapshot.rid);
	await call("POST", "/catalog/updateDatasetBackingFileSystem", { datasetRid: rid, fileSystemId: "ri.foundry.main.filesystem.custom" });
	const unexpected = await call("GET", "/catalog/batch/getDatasetsWithUnexpectedFileSystems?pageSize=1000");
	expect(unexpected.values).toContainEqual({ datasetRid: rid, fileSystemId: "ri.foundry.main.filesystem.custom" });
	expect((await call("GET", `/catalog/batch/getDatasetsWithUnexpectedFileSystems?startDatasetRid=${encodeURIComponent(rid)}&pageSize=1000`)).values.some((entry: { datasetRid: string }) => entry.datasetRid === rid)).toBe(false);
	const secondRid = `${rid}-second`;
	await call("POST", "/catalog/datasets", { datasetRid: secondRid, name: "Second filesystem" });
	await call("POST", "/catalog/updateDatasetBackingFileSystem", { datasetRid: secondRid, fileSystemId: "ri.foundry.main.filesystem.other" });
	const page = await call("GET", "/catalog/batch/getDatasetsWithUnexpectedFileSystems?pageSize=1");
	expect(page.values).toEqual([{ datasetRid: rid, fileSystemId: "ri.foundry.main.filesystem.custom" }]);
	expect(page.nextPageToken).toBe(rid);
	const next = await call("GET", `/catalog/batch/getDatasetsWithUnexpectedFileSystems?startDatasetRid=${encodeURIComponent(page.nextPageToken)}&pageSize=1`);
	expect(next.values).toEqual([{ datasetRid: secondRid, fileSystemId: "ri.foundry.main.filesystem.other" }]);
	expect(next.nextPageToken).toBeNull();
	const secondSnapshot = await call("POST", `/catalog/datasets/${secondRid}/transactions`, { type: "SNAPSHOT" });
	await call("POST", `/catalog/datasets/${secondRid}/transactions/${secondSnapshot.rid}/commit`);
	const keys = [{ datasetRid: secondRid, ref: "master" }, { datasetRid: rid, ref: "master" }];
	const views = await call("POST", "/catalog/batch/view-start-transactions2", keys);
	expect(views.entries.map((entry: { value: { rid: string } }) => entry.value.rid)).toEqual([secondSnapshot.rid, replacement.rid]);
	const branchKeys = keys.map(({ datasetRid }) => ({ datasetRid, branchId: "master" }));
	const branchBatch = await call("POST", "/catalog/batch/branches2", branchKeys);
	expect(branchBatch.entries.map((entry: { value: { transactionRid: string } }) => entry.value.transactionRid)).toEqual([secondSnapshot.rid, replacement.rid]);
	expect(branchBatch.entries.map((entry: { key: unknown }) => entry.key)).toEqual(branchKeys);
	await call("POST", "/catalog/updateDatasetBackingFileSystem", {
		datasetRid: secondRid, fileSystemId: "ri.foundry.main.filesystem.0000-fossantir",
	});
	const restored = await call("GET", "/catalog/batch/getDatasetsWithUnexpectedFileSystems?pageSize=1000");
	expect(restored.values).toContainEqual({ datasetRid: rid, fileSystemId: "ri.foundry.main.filesystem.custom" });
	expect(restored.values.some((entry: { datasetRid: string }) => entry.datasetRid === secondRid)).toBe(false);
});
