import { expect, test } from "bun:test";
import { branches, files, resources, schemas, transactions } from "../lib/store";
import svc, { startCompute } from "../services/foundry-stats";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await svc.handle({
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("stats batch and recent operations read computed dataset and column jobs", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const at = new Date().toISOString();
	const txn = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	resources.push({ rid, name: rid, type: "dataset", parent: null, createdBy: "test", createdAt: at, updatedAt: at });
	branches.push({ id: "master", rid: crypto.randomUUID(), datasetRid: rid, parentBranchId: null, createdAt: at });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "amount", type: "INTEGER", nullable: false }, { name: "other", type: "INTEGER", nullable: false }] });
	transactions.push({ rid: txn, datasetRid: rid, branchId: "master", type: "APPEND", status: "COMMITTED", startedAt: at, closedAt: at });
	files.push({ datasetRid: rid, transactionRid: txn, path: "values.csv", content: "amount,other\n2,6\n6,8\n6,9\n", sizeBytes: 25 });
	await call("POST", `/foundry-stats/api/stats/datasets/${rid}/branches/master`);
	await startCompute(rid, "master");
	const dataset = await call("GET", `/foundry-stats/api/stats/recent/datasets/${rid}/branches/master`);
	expect(dataset.result.succeededDatasetResult.stats.rowCount.exactValue.value).toBe(3);
	for (const path of [
		`/foundry-stats/api/stats/datasets/${rid}/branches/master/columns/amount`,
		`/foundry-stats/api/stats/recent/datasets/${rid}/branches/master/columns/amount`,
	]) {
		const column = await call("GET", path);
		expect(column.result.succeededColumnResult.stats.numericColumnStats.mean).toBeCloseTo(14 / 3);
	}
	for (const path of [
		`/foundry-stats/api/stats/batch/${rid}/branches/master/columns`,
		`/foundry-stats/api/stats/batch/recent/datasets/${rid}/branches/master/columns`,
	]) {
		const batch = await call("POST", path, { columns: ["amount", "missing"] });
		expect(batch.amount.status).toBe("SUCCEEDED");
		expect(batch.missing.status).toBe("FAILED");
	}
	const batch = await call("POST", "/foundry-stats/api/stats/batch/stats", { requests: [{ datasetRid: rid, branch: "master" }] });
	expect(batch[`${rid}:master::`].result.succeededDatasetResult.stats.rowCount.exactValue.value).toBe(3);
	const overlap = await call("POST", "/foundry-stats/api/stats/overlap", { requests: [
		{ datasetRid: rid, leftColumnName: "amount", rightColumnName: "other" },
		{ datasetRid: rid, leftColumnName: "amount", rightColumnName: "amount" },
	] });
	expect(overlap.results.map((entry: any) => entry.overlapCount.exactValue.value)).toEqual([1, 2]);
	expect(overlap.results.map((entry: any) => entry.overlapRatio.exactValue.value)).toEqual([0.5, 1]);
	expect((await call("POST", "/foundry-stats/api/stats/overlap", { requests: [{ datasetRid: rid, leftColumnName: "other", rightColumnName: "amount" }] })).results[0].overlapCount.exactValue.value).toBe(1);
});
