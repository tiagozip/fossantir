import { beforeAll, expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import { files, flush, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const datasetRid = "ri.foundry.main.dataset.flights";
const txnRid = `ri.foundry-catalog.main.transaction.metadata-${crypto.randomUUID()}`;
const buildRid = `ri.foundry.main.build.metadata-${crypto.randomUUID()}`;
transactions.push({ rid: txnRid, datasetRid, branchId: "master", status: "COMMITTED", type: "APPEND", startedAt: "2026-03-01T01:02:03.000Z", closedAt: "2026-03-01T01:02:04.000Z" });
files.push({ path: "part.csv", datasetRid, transactionRid: txnRid, sizeBytes: 5, content: "a\n1\n" });
buildRuns.push({ buildRid, jobRid: `${buildRid}.job`, datasetRid, branch: "master", status: "SUCCEEDED", startedAt: "2026-03-01T01:02:03.000Z", finishedAt: "2026-03-01T01:02:04.000Z", transactionRid: txnRid });

const call = async (path: string, input: unknown) => {
	const url = new URL(`http://localhost/monocle/api${path}`);
	const request = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error("unhandled transaction metadata route");
	return response;
};

test("transaction metadata resolves transaction code and history from stores", async () => {
	await flush();
	const request = { datasetRid, branch: "master", txnRid };
	const codeResponse = await call("/transaction/code", request);
	expect(codeResponse.status).toBe(200);
	const code = await codeResponse.json();
	expect(code.type).toBe("uploaded");
	expect(code.uploaded.files).toEqual([{ path: "part.csv", sizeBytes: 5 }]);
	files.push({ path: "later.csv", datasetRid, transactionRid: txnRid, sizeBytes: 9, content: "a\n2\n3\n" });
	await flush();
	expect((await (await call("/transaction/code", request)).json()).uploaded.files).toEqual([
		{ path: "later.csv", sizeBytes: 9 },
		{ path: "part.csv", sizeBytes: 5 },
	]);
	const txnResponse = await call("/transaction/history-for-txn", request);
	expect(txnResponse.status).toBe(200);
	const byTxn = await txnResponse.json();
	expect(byTxn.dataChange.securedTransaction.rid).toBe(txnRid);
	expect(byTxn.dataChange.buildInfo.buildId).toBe(buildRid);
	const buildResponse = await call("/transaction/history-for-build", { datasetRid, branch: "master", buildRid });
	expect(buildResponse.status).toBe(200);
	const byBuild = await buildResponse.json();
	expect(byBuild).toEqual(byTxn);
	expect(byBuild.dataChange.securedTransaction.transaction.type).toBe("APPEND");
	expect((await call("/transaction/history-for-build", { datasetRid, branch: "other", buildRid })).status).toBe(404);
	expect((await call("/transaction/history-for-txn", { ...request, txnRid: "missing" })).status).toBe(404);
});
