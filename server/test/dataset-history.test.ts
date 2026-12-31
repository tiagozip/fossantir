import { expect, test } from "bun:test";
import { transactions } from "../lib/store";
import history from "../services/dataset-history";

const rid = "ri.foundry.main.dataset.history-pass";

for (let index = 0; index < 9; index++)
	transactions.push({
		rid: `ri.foundry-catalog.main.transaction.history-pass-${index}`,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: index === 0 ? "SNAPSHOT" : "APPEND",
		startedAt: `2026-01-01T00:00:0${index}.000Z`,
		closedAt: `2026-01-01T00:00:0${index}.500Z`,
	});

const page = async (request: Record<string, unknown>) => {
	const url = new URL("http://localhost/monocle/api/transaction/history");
	const response = await history.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => request,
	});
	return response?.json();
};

const rids = (data: {
	history: { dataChange: { securedTransaction: { rid: string } } }[];
}) => data.history.map((item) => item.dataChange.securedTransaction.rid);

test("the initial page, the follow-up page and the top refresh agree on the newest transactions", async () => {
	const first = await page({ rid, branch: "master", pageSize: 3 });
	const second = await page({
		rid,
		branch: "master",
		pageSize: 20,
		pageToken: first.pageToken,
	});
	const refresh = await page({ rid, branch: "master", pageSize: 5 });
	expect(rids(first)).toHaveLength(3);
	expect(first.pageToken).toBe("3");
	expect(rids(second)).toHaveLength(6);
	expect(second.pageToken).toBeNull();
	expect(rids(refresh)).toEqual([...rids(first), ...rids(second)].slice(0, 5));
	expect(rids(first)[0]).toBe(
		"ri.foundry-catalog.main.transaction.history-pass-8",
	);
});

test("repeated polling returns identical pages so the client never marks the top behind", async () => {
	const a = await page({ rid, branch: "master", pageSize: 5 });
	const b = await page({ rid, branch: "master", pageSize: 5 });
	expect(b).toEqual(a);
});

test("committed filter drops open and aborted transactions", async () => {
	transactions.push({
		rid: "ri.foundry-catalog.main.transaction.history-pass-open",
		datasetRid: rid,
		branchId: "master",
		status: "OPEN",
		type: "APPEND",
		startedAt: "2026-01-01T00:01:00.000Z",
		closedAt: null,
	});
	const all = await page({ rid, branch: "master", pageSize: 20 });
	const committed = await page({
		rid,
		branch: "master",
		pageSize: 20,
		onlyCatalogTxns: true,
	});
	expect(rids(all)).toHaveLength(10);
	expect(rids(committed)).toHaveLength(9);
});
