import { afterAll, expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { branches, byRid, files, flush, transactions } from "../lib/store";
import catalog from "../services/foundry-catalog";
import proxy from "../services/foundry-data-proxy";

const base = "/foundry-catalog/api";
const catalogOperationPaths = [
	"/catalog/events",
	"/catalog/events/offset",
	"/catalog/updateDatasetBackingFileSystem",
	"/catalog/createDataset2",
	"/catalog/createDatasetWithParent",
	"/catalog/datasets",
	"/catalog/datasets/{datasetRid}/branches/{branchId}",
	"/catalog/datasets/{datasetRid}/branchesUpdate2/{branchId}",
	"/catalog/datasets/{datasetRid}/reverse-transactions-in-view/{viewTransactionRid}/from/{newestTransactionRid}",
	"/catalog/datasets/{datasetRid}/reverse-transactions2/{startRef}",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/abortWithMetadata",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/completeDeletion",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/addToDeleteTransaction",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/openTempCreds/{logicalPath}",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/pagedTempCreds",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/pathReplace2",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/register",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/remove",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/files/rename2",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/provenance",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/unmark",
	"/catalog/datasets/{datasetRid}/transactions/{transactionRid}/void",
	"/catalog/datasets/{datasetRid}/views/{endRef}/file2/{logicalPath}",
	"/catalog/datasets/{datasetRid}/views/{endRef}/fileTempCreds/{logicalPath}",
	"/catalog/datasets/{datasetRid}/views/{endRef}/fileTempCreds/batch",
	"/catalog/datasets/{datasetRid}/views/{endRef}/stats",
	"/catalog/datasets/{datasetRid}/views/{endTransactionRid}/diff/{previousEndTransactionRid}",
	"/catalog/datasets/{datasetRid}/views/{endTransactionRid}/read-files-permission",
	"/catalog/datasets/{datasetRid}/views2/{endRef}/credentials/{logicalPath}",
	"/catalog/datasets/{datasetRid}/views2/{endRef}/filesTempCreds",
	"/catalog/datasets/{datasetRid}/views2/{endRef}/range",
] as const;
const exercisedPaths = new Set<string>();
afterAll(() => {
	for (const path of catalogOperationPaths) {
		const pattern = new RegExp(`^${path.replace(/\{[^}]+\}/g, "[^/]+")}$`);
		expect([...exercisedPaths].some((value) => pattern.test(value))).toBe(true);
	}
});
const rid = `ri.foundry.main.dataset.catalog-${crypto.randomUUID()}`;
const fs = `ri.foundry.main.filesystem.${crypto.randomUUID()}`;
const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await catalog.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeLessThan(300);
	exercisedPaths.add(url.pathname.slice(base.length));
	return response.status === 204 ? null : response.json();
};
const get = (path: string) => call("GET", path);
const post = (path: string, input?: unknown) => call("POST", path, input);
const del = (path: string, input?: unknown) => call("DELETE", path, input);
const root = `/catalog/datasets/${rid}`;
const transaction = (txn: string) => `${root}/transactions/${txn}`;
const filePath = (txn: string) => `${transaction(txn)}/files`;
const view = (ref: string) => `${root}/views/${ref}`;

test("CatalogService datasets, branches, filesystem and batch updates persist", async () => {
	const dataset = await post("/catalog/datasets", { datasetRid: rid, name: "Test catalog dataset" });
	expect(dataset.rid).toBe(rid);
	expect((await get(root)).rid).toBe(rid);
	expect((await post("/catalog/batch/datasets2", [{ datasetRid: rid }])).entries[0].value.rid).toBe(rid);
	expect((await get(`${root}/branches`))).toContain("master");
	expect((await post("/catalog/datasets/branches", [{ datasetRid: rid }])).entries[0].value[0].id).toBe("master");
	await post("/catalog/updateDatasetBackingFileSystem", { datasetRid: rid, fileSystemId: fs });
	expect((await get(root)).fileSystemId).toBe(fs);
	expect((await kvGet<{ fileSystemId: string }>("catalog-backing-filesystems", rid))?.fileSystemId).toBe(fs);
	expect((await get("/catalog/fileSystems")).some((item: { rid: string }) => item.rid === fs)).toBe(true);
	expect((await post("/catalog/batch/branches/branchesCreate2", [{ datasetRid: rid, branchId: "feature" }])).entries).toHaveLength(1);
	expect((await get(`${root}/branches2/feature`)).branchId).toBe("feature");
	expect((await post(`${root}/branchesUpdate2/feature`, { parentBranchId: "master" })).ancestorBranchIds).toEqual(["master"]);
	await post("/catalog/batch/branches/branchesCreate2", [{ datasetRid: rid, branchId: "other" }]);
	expect((await post("/catalog/datasets/branchesUpdate2", [{ datasetRid: rid, branchId: "feature", parentBranchId: "other" }])).entries[0].value.ancestorBranchIds).toEqual(["other"]);
	expect((await get(`${root}/branches2/feature`)).ancestorBranchIds).toEqual(["other"]);
	await del(`${root}/branches/other`);
	expect((await del("/catalog/batch/branches", [{ datasetRid: rid, branchId: "feature" }])).entries).toHaveLength(1);
	await post("/catalog/batch/branches/branchesCreate2", [{ datasetRid: rid, branchId: "feature" }]);
	await del(`${root}/branches/feature`);
	expect(branches.some((b) => b.datasetRid === rid && b.id === "feature")).toBe(false);
	const unexpected = await get("/catalog/batch/getDatasetsWithUnexpectedFileSystems?pageSize=1000");
	expect(unexpected.values).toContainEqual({ datasetRid: rid, fileSystemId: fs });
	await flush();
	const [stored] = await pg`select name from resources where rid = ${rid}`;
	expect(stored.name).toBe("Test catalog dataset");
});

test("dataset creation variants retain client names and parents and list current filesystems", async () => {
	const parentRid = "ri.compass.main.folder.datasets";
	const name = `Variant ${crypto.randomUUID()}`;
	const first = await post("/catalog/createDataset2", { type: "requestWithName", requestWithName: { name, parentRid, markings: [] } });
	const second = await post("/catalog/createDatasetWithParent", { name, parentRid });
	expect(first.rid).not.toBe(second.rid);
	expect(byRid(first.rid)).toMatchObject({ name, parent: parentRid, markings: [] });
	expect(byRid(second.rid)).toMatchObject({ name, parent: parentRid });
	await post("/catalog/updateDatasetBackingFileSystem", { datasetRid: first.rid, fileSystemId: fs });
	const datasets = await get("/catalog/datasets");
	expect(datasets).toContainEqual({ rid: first.rid, fileSystemId: fs });
	expect(datasets).toContainEqual({ rid: second.rid, fileSystemId: "ri.foundry.main.filesystem.0000-fossantir" });
	await flush();
	const saved = await pg`select rid, name, parent from resources where rid in ${pg([first.rid, second.rid])}`;
	expect(saved).toHaveLength(2);
	expect(saved.every((item) => item.name === name && item.parent === parentRid)).toBe(true);
	await del("/catalog/datasets", { datasetRid: first.rid });
	await del("/catalog/datasets", { datasetRid: second.rid });
});

const file = "a.csv";
const second = "b.csv";

test("CatalogService transactions, view pages, file mutations and history reflect committed data", async () => {
	const offset = await get("/catalog/events/offset");
	const first = await post(`${root}/transactions`, { type: "SNAPSHOT" });
	const t1 = first.rid as string;
	const firstFiles = filePath(t1);
	const opened = await post(`${firstFiles}/openTempCreds/${file}`);
	expect(opened.logicalPath).toBe(file);
	expect((await kvGet("catalog-open-files", `${t1}:${file}`))).toBeTruthy();
	const upload = new URL(opened.uri);
	const uploaded = await proxy.handle({ url: upload, path: upload.pathname, method: "POST", req: new Request(upload, { method: "POST", body: "col\nfirst\n" }), body: async () => undefined });
	expect(uploaded?.status).toBe(204);
	expect(files.find((f) => f.transactionRid === t1 && f.path === file)?.content).toBe("col\nfirst\n");
	await post(`${firstFiles}/register`, [{ logicalPath: file, content: "col\nfirst\n" }, { logicalPath: second, content: "col\nsecond\n" }]);
	expect((await get(`${firstFiles}/pagedTempCreds?pageSize=1&logicalPath=a`)).values[0].logicalPath).toBe(file);
	await post(`${firstFiles}/rename2`, { from: file, to: "renamed.csv" });
	await post(`${firstFiles}/pathReplace2`, { from: "renamed", to: "moved" });
	expect(files.some((f) => f.transactionRid === t1 && f.path === "moved.csv")).toBe(true);
	await post(`${firstFiles}/remove?logicalPath=${encodeURIComponent(second)}`);
	expect(files.some((f) => f.transactionRid === t1 && f.path === second)).toBe(false);
	await post(`${firstFiles}/register`, [{ logicalPath: second, content: "col\nsecond\n" }]);
	await post(transaction(t1), "SNAPSHOT");
	await post(`${transaction(t1)}/provenance`, { source: "catalog-test" });
	expect(await kvGet("catalog-provenance", t1)).toEqual({ source: "catalog-test" });
	await post(`${transaction(t1)}/commit`);
	expect((await get(`${root}/transactions/${t1}`)).status).toBe("COMMITTED");
	expect((await post("/catalog/batch/transactions2", [{ datasetRid: rid, ref: t1 }])).entries[0].value.rid).toBe(t1);
	expect((await get(`${root}/reverse-transactions2/${t1}`)).values[0].rid).toBe(t1);
	expect((await get(`${root}/reverse-transactions-in-view/${t1}/from/${t1}`)).values[0].rid).toBe(t1);
	expect((await get(`${view(t1)}/stats`)).numFiles).toBe(2);
	expect((await get(`${view(t1)}/file2/moved.csv`)).logicalPath).toBe("moved.csv");
	expect((await get(`${view(t1)}/fileTempCreds/moved.csv`)).fileResource.logicalPath).toBe("moved.csv");
	expect((await post(`${view(t1)}/fileTempCreds/batch`, ["moved.csv", "missing"])).entries).toHaveLength(1);
	const credentials = await post(`${root}/views2/${t1}/credentials/moved.csv`);
	const download = new URL(credentials.uri);
	const downloaded = await proxy.handle({ url: download, path: download.pathname, method: "GET", req: new Request(download), body: async () => undefined });
	expect(downloaded?.status).toBe(200);
	expect(await downloaded?.text()).toBe("col\nfirst\n");
	expect((await get(`${root}/views2/${t1}/files`)).values).toHaveLength(2);
	expect((await get(`${root}/views2/${t1}/filesTempCreds`)).values).toHaveLength(2);
	expect((await get(`${root}/views2/${t1}/range`)).endTransactionRid).toBe(t1);
	expect((await get(`${view(t1)}/read-files-permission`)).hasPermission).toBe(true);
	const secondTxn = await post(`${root}/transactions`, { type: "APPEND" });
	const t2 = secondTxn.rid as string;
	await post(`${filePath(t2)}/register`, [{ logicalPath: "third.csv", content: "col\nthird\n" }]);
	await post(`${transaction(t2)}/commit`);
	expect((await get(`${root}/views/${t2}/diff/${t1}`)).values).toContainEqual(expect.objectContaining({ logicalPath: "third.csv", modificationType: "ADDED" }));
	expect((await get(`${root}/reverse-transactions-in-view/${t2}/from/${t2}`)).values.map((item: { rid: string }) => item.rid)).toEqual([t2, t1]);
	expect((await get(`${root}/reverse-transactions2/${t2}`)).values.map((item: { rid: string }) => item.rid)).toEqual([t2, t1]);
	expect((await get(`${view(t2)}/stats`)).numFiles).toBe(3);
	expect((await post(`${root}/branchesUpdate2/master`, t1)).transactionRid).toBe(t1);
	expect((await get(`${root}/transactions/${t2}`)).status).toBe("ABORTED");
	expect((await get(`${root}/views2/master/files`)).values).toHaveLength(2);
	expect((await get("/catalog/events/offset")).valueOf()).toBeGreaterThan(offset);
	expect((await get(`/catalog/events?pageToken=${offset}&limit=1`)).values[0].transactionRid).toBe(t1);
	expect((await get(`/catalog/events?pageToken=${offset}&limit=10&types=TRANSACTION_COMMITTED`)).values.every((event: { type: string }) => event.type === "TRANSACTION_COMMITTED")).toBe(true);
	expect((await get(`/catalog/events?pageToken=${offset}&limit=10&types=TRANSACTION_COMMITTED,TRANSACTION_STARTED`)).values.some((event: { type: string }) => event.type === "TRANSACTION_STARTED")).toBe(true);
	const deletion = await post(`${root}/transactions`, { type: "DELETE" });
	const td = deletion.rid as string;
	await post(`${filePath(td)}/addToDeleteTransaction`, ["moved.csv"]);
	expect((await get(`${filePath(td)}/pagedTempCreds?logicalPath=moved`)).values[0].logicalPath).toBe("moved.csv");
	await post(`${transaction(td)}/completeDeletion`);
	expect((await get(`${view(td)}/stats`)).numFiles).toBe(1);
	await del(`${transaction(td)}/void`);
	expect((await get(`${root}/transactions/${td}`)).isDataDeleted).toBe(true);
	await post(`${transaction(td)}/unmark`);
	expect((await get(`${root}/transactions/${td}`)).isDataDeleted).toBe(false);
	const aborted = await post(`${root}/transactions`, { type: "APPEND" });
	await post(`${transaction(aborted.rid)}/abortWithMetadata`, { reason: "test" });
	expect((await get(`${root}/transactions/${aborted.rid}`)).status).toBe("ABORTED");
	expect(await kvGet("catalog-abort-metadata", aborted.rid)).toEqual({ reason: "test" });
	await del("/catalog/datasets", { datasetRid: rid });
	expect(transactions.some((t) => t.datasetRid === rid)).toBe(false);
	expect(branches.some((b) => b.datasetRid === rid)).toBe(false);
	await flush();
	expect(await pg`select rid from resources where rid = ${rid}`).toHaveLength(0);
});
