import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { branchesOf, txnsOf } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { restrictedViewInfo } from "../services/row-level-policy-service-api";

await migrate();
await loadServices();
const base = "/row-level-policy-service/api";
const call = async (method: string, suffix: string, payload?: unknown) => {
	const url = new URL(`http://localhost${base}${suffix}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	expect(response.status).toBeLessThan(300);
	return response;
};

test("restricted view updates, rebase and transactions share persisted view state", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const rid = (await (await call("POST", "/restricted-view/create", { datasetRid, name: "operations view" })).json()).restrictedViewRid;
	await call("PUT", `/restricted-view/views/${rid}`, { assumedMarkings: ["alpha"] });
	expect((await (await call("GET", `/restricted-view/views/${rid}/metadata`)).json()).assumedMarkings).toEqual(["alpha"]);
	await call("POST", `/restricted-view/views/${rid}/updated-assumed-markings`, { assumedMarkings: ["beta"] });
	expect((await (await call("GET", `/restricted-view/views/${rid}/metadata`)).json()).assumedMarkings).toEqual(["beta"]);
	const branch = branchesOf(datasetRid).find((item) => item.id === "master");
	if (!branch) throw new Error("missing master branch");
	await call("POST", `/restricted-view/views/${rid}/branch/rebase`, { sourceBranch: branch.rid, assumedMarkings: ["gamma"] });
	expect((await (await call("GET", `/restricted-view/views/${rid}/metadata`)).json()).assumedMarkings).toEqual(["gamma"]);
	const branchResult = await (await call("GET", `/restricted-view/views/${rid}/branch?branchRid=${encodeURIComponent(branch.rid)}`)).json();
	expect(branchResult.restrictedViewRid).toBe(rid);
	expect(branchResult.branchRid).toBe(branch.rid);
	const backing = txnsOf(datasetRid).findLast((txn) => txn.status === "COMMITTED" && txn.branchId === "master");
	if (!backing) throw new Error("missing master transaction");
	const backingTransactionRid = backing.rid;
	const transactionRid = (await (await call("POST", `/restricted-view/views/${rid}/transactions`, { backingTransactionRid })).json()).restrictedViewTransactionRid;
	const metadata = await (await call("GET", `/restricted-view/views/${rid}/transactions/${transactionRid}/metadata`)).json();
	expect(metadata.backingTransactionRid).toBe(backingTransactionRid);
	expect(metadata.restrictedViewTransactionRid).toBe(transactionRid);
	expect(restrictedViewInfo(rid)?.assumedMarkings).toEqual(["gamma"]);
	const stored = await kvGet<Array<{ rid: string; backingTransactionRid: string }>>("restricted-view-transactions", rid);
	expect(stored?.find((txn) => txn.rid === transactionRid)?.backingTransactionRid).toBe(backingTransactionRid);
});
