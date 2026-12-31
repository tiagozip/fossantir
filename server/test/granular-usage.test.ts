import { beforeAll, expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import { files, me, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, data: unknown = {}) => {
	const url = new URL(`http://localhost/usage-aggregator/api${path}`);
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
	const response = await dispatch(req, url, url.pathname);
	expect(response?.status).toBe(200);
	return response?.json();
};

test("granular usage buckets and ranks project datasets with uncaptured transactions", async () => {
	const id = crypto.randomUUID();
	const project = `ri.compass.main.folder.${id}`;
	const first = `ri.foundry.main.dataset.a-${id}`;
	const second = `ri.foundry.main.dataset.b-${id}`;
	const stamp = new Date();
	stamp.setUTCHours(12, 0, 0, 0);
	const closedAt = stamp.toISOString();
	const date = `${closedAt.slice(0, 10)}T00:00:00.000Z`;
	resources.push({ rid: project, name: id, type: "compass-project", parent: null, createdBy: me.id, createdAt: closedAt, updatedAt: closedAt });
	for (const [rid, seconds, sizeBytes] of [[first, 5, 12], [second, 10, 8]] as const) {
		resources.push({ rid, name: rid, type: "dataset", parent: project, createdBy: me.id, createdAt: closedAt, updatedAt: closedAt });
		transactions.push({ rid, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: new Date(stamp.getTime() - seconds * 1000).toISOString(), closedAt });
		files.push({ path: "sample.csv", datasetRid: rid, transactionRid: rid, content: "", sizeBytes });
	}
	try {
		expect(await call(`/usage/granular/dataset/${first}`)).toEqual({ batchCompute: { data: { [date]: 5 } }, catalogStorage: { data: { [date]: 12 } } });
		expect(await call("/usage/granular/dataset/batch", { datasets: [second], dimensions: ["BATCH_COMPUTE"], period: "DAILY" })).toEqual({ data: { [second]: { batchCompute: { data: { [date]: 10 } } } } });
		expect(await call(`/usage/granular/project/${project}`)).toEqual({ batchCompute: { data: { [date]: 15 } }, catalogStorage: { data: { [date]: 20 } } });
		expect((await call(`/usage/granular/top/project/${project}`, { dimensions: ["CATALOG_STORAGE"], limit: 1 })).datasets).toEqual([{ datasetRid: first, total: 12, usage: { catalogStorage: { data: { [date]: 12 } } } }]);
		expect((await call(`/usage/granular/top/uncaptured/project/${project}`, { dimensions: ["BATCH_COMPUTE"], limit: 1 })).datasets).toEqual([{ datasetRid: second, total: 10, usage: { batchCompute: { data: { [date]: 10 } } } }]);
		buildRuns.push({ buildRid: `build-${id}`, jobRid: `job-${id}`, datasetRid: second, branch: "master", status: "SUCCEEDED", startedAt: new Date(stamp.getTime() - 20_000).toISOString(), finishedAt: closedAt, transactionRid: second });
		expect((await call(`/usage/granular/dataset/${second}`)).batchCompute.data[date]).toBe(20);
		const monthly = await call(`/usage/granular/project/${project}`, { period: "MONTHLY", dimensions: ["CATALOG_STORAGE"] });
		expect(monthly.batchCompute).toBeUndefined();
		expect(Object.values(monthly.catalogStorage.data)).toEqual([20]);
		expect((await call(`/usage/granular/top/uncaptured/project/${project}`, { dimensions: ["BATCH_COMPUTE"] })).datasets.map((item: { datasetRid: string }) => item.datasetRid)).toEqual([first]);
		expect((await call("/usage/granular/dataset/batch", { datasets: [first, "missing", first] })).data).toEqual({
			[first]: { batchCompute: { data: { [date]: 5 } }, catalogStorage: { data: { [date]: 12 } } },
		});
		for (const path of [`/usage/granular/dataset/${first}`, "/usage/granular/dataset/batch", `/usage/granular/project/${project}`, `/usage/granular/top/project/${project}`, `/usage/granular/top/uncaptured/project/${project}`]) {
			const filtered = await call(path, { datasets: [first], dimensions: ["CATALOG_STORAGE"], period: "MONTHLY", limit: 2 });
			if (path.includes("uncaptured")) expect(filtered.datasets).toEqual([]);
			else if (path.includes("top/project")) expect(filtered.datasets.map((item: { datasetRid: string }) => item.datasetRid)).toEqual([first, second]);
			else if (path.endsWith("batch")) expect(filtered.data[first].batchCompute).toBeUndefined();
			else expect(filtered.batchCompute).toBeUndefined();
		}
	} finally {
		const runIndex = buildRuns.findIndex(run => run.buildRid === `build-${id}`);
		if (runIndex >= 0) buildRuns.splice(runIndex, 1);
		files.splice(files.findIndex(file => file.datasetRid === first), 2);
		transactions.splice(transactions.findIndex(txn => txn.datasetRid === first), 2);
		resources.splice(resources.findIndex(resource => resource.rid === project), 3);
	}
});
