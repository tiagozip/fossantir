import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { branches, branchesOf, transactions, txnsOf } from "../lib/store";
import rowLevelPolicy, { restrictedViewInfo } from "../services/row-level-policy-service-api";

const call = async (path: string, method: string, body?: unknown) => {
	const url = new URL(path, "http://localhost");
	const res = await rowLevelPolicy.handle({ path, method, url, req: new Request(url, { method }), body: async () => body });
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

test("rebase validates the backing branch and transactions snapshot committed data", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const created = await call("/row-level-policy-service/api/restricted-view/create", "POST", { datasetRid, branchId: "master" });
	expect(created.status).toBe(200);
	const { restrictedViewRid } = await created.json();
	const base = `/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}`;
	const branch = branchesOf(datasetRid).find((b) => b.id === "master");
	if (!branch) throw new Error("missing seed branch");
	const featureBranch = { ...branch, id: `feature-${crypto.randomUUID().slice(0, 8)}`, rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, parentBranchId: "master" };
	branches.push(featureBranch);
	const masterTxn = txnsOf(datasetRid).find((txn) => txn.branchId === branch.id && txn.status === "COMMITTED");
	if (!masterTxn) throw new Error("missing seed transaction");
	const featureTxn = { ...masterTxn, rid: `ri.foundry.main.transaction.${crypto.randomUUID()}`, branchId: featureBranch.id };
	transactions.push(featureTxn);
	expect((await call(`${base}/branch/rebase`, "POST", { sourceBranch: "missing" })).status).toBe(404);
	expect((await call(`/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}/branch/rebase`, "POST", { sourceBranch: featureBranch.rid, assumedMarkings: ["test-marking"] })).status).toBe(204);
	expect(restrictedViewInfo(restrictedViewRid)).toMatchObject({ branchId: featureBranch.id, assumedMarkings: ["test-marking"] });
	const persistedViews = await kvGet<{ entries: Array<[string, { branchId?: string; assumedMarkings?: string[] }]> }>("row-level-policy-service", "restricted-views");
	expect(persistedViews?.entries.find(([rid]) => rid === restrictedViewRid)?.[1]).toMatchObject({ branchId: featureBranch.id, assumedMarkings: ["test-marking"] });
	const backing = txnsOf(datasetRid).find((t) => t.branchId === featureBranch.id && t.status === "COMMITTED");
	expect(backing?.rid).toBe(featureTxn.rid);
	expect((await call(`${base}/transactions`, "POST", { backingTransactionRid: masterTxn.rid })).status).toBe(404);
	const transaction = await call(`/row-level-policy-service/api/restricted-view/views/${restrictedViewRid}/transactions`, "POST", { backingTransactionRid: backing?.rid });
	expect(transaction.status).toBe(200);
	const { restrictedViewTransactionRid } = await transaction.json();
	const metadata = await call(`${base}/transactions/${restrictedViewTransactionRid}/metadata`, "GET");
	expect(await metadata.json()).toMatchObject({ rid: restrictedViewTransactionRid, backingTransactionRid: backing?.rid, branchId: featureBranch.id, status: "COMMITTED" });
	const parallel = await Promise.all(Array.from({ length: 3 }, () => call(`${base}/transactions`, "POST", { backingTransactionRid: backing?.rid })));
	const ids = await Promise.all(parallel.map(async (response) => {
		expect(response.status).toBe(200);
		return (await response.json()).restrictedViewTransactionRid;
	}));
	const stored = await kvGet<Array<{ rid: string; backingTransactionRid: string }>>("restricted-view-transactions", restrictedViewRid);
	expect(stored).toHaveLength(4);
	expect(stored?.map((txn) => txn.rid).sort()).toEqual([...ids, restrictedViewTransactionRid].sort());
	expect(stored?.every((txn) => txn.backingTransactionRid === backing?.rid)).toBe(true);
});
