import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { filesOf, txnsOf } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { dispatch, loadServices } from "../router";
import service from "../services/dataset-views";
import { executeSqlQuery } from "../services/foundry-sql-server";
import proxy from "../services/foundry-data-proxy";
import { handleDatasetPreviewSyncOrAsync } from "../services/dataset-preview";
import { applyGrantPatches } from "../services/compass-extras";

beforeAll(loadServices);

const makeCall = (throughRouter: boolean) => async (path: string, method = "GET", input: unknown = {}) => {
	const url = new URL(`http://localhost${path === "/views" ? "/edits/api/views" : `/edits/api${path}`}`);
	const response = throughRouter
		? await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(input) }), url, url.pathname)
		: await service.handle({ path: url.pathname, url, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const call = makeCall(false);

test("dataset view unions multiple backing datasets live without copying files", async () => {
	const view = createDatasetAt(`/Home/UnionView-${crypto.randomUUID()}`);
	const first = createDatasetAt(`/Home/First-${crypto.randomUUID()}`);
	const second = createDatasetAt(`/Home/Second-${crypto.randomUUID()}`);
	const fields = [
		{ name: "id", type: "STRING", nullable: false },
		{ name: "amount", type: "INTEGER", nullable: false },
	];
	commitCsv(first, "master", "SNAPSHOT", "id,amount\na,1\n", fields);
	commitCsv(second, "master", "SNAPSHOT", "id,amount\nb,2\n", fields);
	const created = await call("/views", "POST", {
		viewDatasetLocator: { type: "datasetRid", datasetRid: view },
		backingDatasets: [{ datasetRid: first }, { datasetRid: second }],
		branch: "master",
		autoUpdate: false,
	});
	expect(created.status).toBe(200);
	expect(filesOf(view)).toHaveLength(0);
	expect(txnsOf(view)).toHaveLength(0);
	expect((await execute(scan(view))).rows).toEqual([["a", 1], ["b", 2]]);
	expect((await executeSqlQuery(`SELECT id, amount FROM "${view}" ORDER BY id`)).rows).toEqual([["a", 1], ["b", 2]]);
	commitCsv(second, "master", "APPEND", "id,amount\nc,3\n", fields);
	expect((await execute(scan(view))).rows).toEqual([["a", 1], ["b", 2], ["c", 3]]);
	expect(filesOf(view)).toHaveLength(0);
	expect(txnsOf(view)).toHaveLength(0);
	const url = new URL(`http://localhost/foundry-data-proxy/api/dataproxy/datasets/${view}/branches/master/preview`);
	const preview = await proxy.handle({ url, path: url.pathname, method: "GET", req: new Request(url), body: async () => ({}) });
	if (!preview) throw new Error("Unhandled union preview");
	expect(preview.status).toBe(200);
	expect((await preview.json()).rows).toEqual([["a", "1"], ["b", "2"], ["c", "3"]]);
	expect(await kvGet("dataset-views", JSON.stringify([view, "master"]))).toMatchObject({ backingDatasets: [{ datasetRid: first }, { datasetRid: second }] });
	const cycle = await call("/views", "POST", { viewDatasetRid: first, backingDatasets: [{ datasetRid: view }] });
	expect(cycle.status).toBe(400);
	expect((await execute(scan(view))).rows).toHaveLength(3);
	const contourPreview = await handleDatasetPreviewSyncOrAsync(view, "master", new URL("http://localhost"));
	expect(contourPreview.status).toBe(200);
	expect((await contourPreview.json()).success.rows).toEqual([["a", 1], ["b", 2], ["c", 3]]);
	commitCsv(first, "draft", "SNAPSHOT", "id,amount\ndraft,4\n", fields);
	expect((await call("/views", "POST", { viewDatasetRid: view, branch: "draft", backingDatasets: [{ datasetRid: first, branch: "draft" }] })).status).toBe(200);
	expect((await execute(scan(view), { branchId: "draft" })).rows).toEqual([["draft", 4]]);
	expect((await execute(scan(view))).rows).toHaveLength(3);
});

test("live union reads enforce backing dataset permissions in planner and SQL", async () => {
	const source = createDatasetAt(`/Home/Private-${crypto.randomUUID()}`);
	const view = createDatasetAt(`/Home/SharedView-${crypto.randomUUID()}`);
	commitCsv(source, "master", "SNAPSHOT", "id\nsecret\n", [{ name: "id", type: "STRING", nullable: false }]);
	expect((await call("/views", "POST", { viewDatasetRid: view, backingDatasets: [{ datasetRid: source }] })).status).toBe(200);
	const reader = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
	const patch = { patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: reader.id } } };
	applyGrantPatches(view, [patch]);
	applyGrantPatches(source, [patch]);
	await userContext.run(reader, async () => {
		expect((await execute(scan(view))).rows).toEqual([["secret"]]);
		expect((await executeSqlQuery(`SELECT * FROM "${view}"`)).rows).toEqual([["secret"]]);
	});
	applyGrantPatches(source, [{ ...patch, patchOperation: "REMOVE" }]);
	await userContext.run(reader, async () => {
		await expect(execute(scan(view))).rejects.toThrow();
		await expect(executeSqlQuery(`SELECT * FROM "${view}"`)).rejects.toThrow();
	});
});

test("views configure backing datasets, fork branches and materialize keyed snapshots", async () => {
	const call = makeCall(true);
	const target = createDatasetAt(`/Home/View-${crypto.randomUUID()}`);
	const source = createDatasetAt(`/Home/Source-${crypto.randomUUID()}`);
	const extra = createDatasetAt(`/Home/Extra-${crypto.randomUUID()}`);
	const fields = [ { name: "id", type: "STRING", nullable: false }, { name: "amount", type: "INTEGER", nullable: false } ];
	commitCsv(source, "master", "SNAPSHOT", "id,amount\na,1\nb,2\n", fields);
	commitCsv(extra, "master", "SNAPSHOT", "id,amount\na,9\n", fields);
	const locator = { viewDatasetRid: target, branch: "master" };
	expect((await call("/views", "POST", { viewDatasetLocator: { type: "datasetRid", datasetRid: target }, backingDatasets: [{ datasetRid: source }], branch: "master", autoUpdate: false })).status).toBe(200);
	expect((await call(`/views/${target}/branch/master`)).data.backingDatasets).toEqual([{ datasetRid: source }]);
	expect((await call("/views/add", "PUT", { ...locator, backingDatasets: [{ datasetRid: extra }] })).status).toBe(200);
	expect(await kvGet("dataset-views", JSON.stringify([target, "master"]))).toMatchObject({ backingDatasets: [{ datasetRid: source }, { datasetRid: extra }] });
	const key = { columns: ["id"], resolution: { type: "duplicate", duplicate: { resolutionStrategy: { type: "latestWinsMultipleColumns", latestWinsMultipleColumns: { orderingColumns: ["amount"] } } } } };
	expect((await call("/views/primary-key", "POST", { ...locator, primaryKey: key })).data.primaryKey).toEqual(key);
	const refreshed = await call("/views/refresh", "POST", locator);
	expect(refreshed.status).toBe(200);
	expect(refreshed.data.rowCount).toBe(2);
	const rows = await execute(scan(target));
	expect(rows.rows).toEqual(expect.arrayContaining([["a", 9], ["b", 2]]));
	expect((await call("/views/branch", "POST", { ...locator, branch: "draft", sourceBranch: "master" })).status).toBe(200);
	expect((await call("/views/update", "POST", { ...locator, backingDatasets: [{ datasetRid: source }], autoUpdate: true })).status).toBe(200);
	const updated = await call(`/views/${target}/branch/master`);
	expect(updated.data.backingDatasets).toEqual([{ datasetRid: source }]);
	expect(updated.data.rowCount).toBe(2);
	expect((await execute(scan(target))).rows).toEqual(expect.arrayContaining([["a", 1], ["b", 2]]));
	expect((await call(`/views/${target}/branch/draft`)).data.backingDatasets.length).toBe(2);
	expect(await kvGet("dataset-views", JSON.stringify([target, "draft"]))).toMatchObject({ branch: "draft", backingDatasets: [{ datasetRid: source }, { datasetRid: extra }], primaryKey: key });
	expect((await call("/views/branch", "DELETE", { ...locator, branch: "draft" })).status).toBe(200);
	expect(await kvGet("dataset-views", JSON.stringify([target, "draft"]))).toBeUndefined();
	expect((await call(`/views/${target}/branch/draft`)).status).toBe(404);
	expect((await call(`/views/${target}/branch/master`)).data.backingDatasets).toEqual([{ datasetRid: source }]);
	commitCsv(extra, "master", "SNAPSHOT", "id,amount,deleted\na,20,true\nb,2,false\n", [
		...fields,
		{ name: "deleted", type: "BOOLEAN", nullable: false },
	]);
	await call("/views/add", "PUT", { ...locator, backingDatasets: [{ datasetRid: extra }] });
	const withDeletion = {
		columns: ["id"],
		resolution: {
			type: "duplicate",
			duplicate: {
				deletionColumn: "deleted",
				resolutionStrategy: { type: "latestWinsMultipleColumns", latestWinsMultipleColumns: { orderingColumns: ["amount"] } },
			},
		},
	};
	expect((await call("/views/primary-key", "POST", { ...locator, primaryKey: withDeletion })).status).toBe(200);
	const afterDelete = await call("/views/refresh", "POST", locator);
	expect(afterDelete.data.rowCount).toBe(1);
	expect((await execute(scan(target))).rows).toEqual([["b", 2, false]]);
});
