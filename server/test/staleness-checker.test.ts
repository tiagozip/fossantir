import { expect, test } from "bun:test";
import { worksheetStalenessEndpoint } from "../../scripts/operations/worksheet-staleness-endpoints";
import { datasetHead } from "../lib/dataset-staleness";
import { transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const post = (path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	return dispatch(new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	}), url, url.pathname);
};

test("checker follows branch heads and ignores open transactions", async () => {
	expect(worksheetStalenessEndpoint("StalenessCheckerService", "/staleness/check")).toBe("build2Api");
	const datasetRid = "ri.foundry.main.dataset.flights";
	const branchId = `checker-${crypto.randomUUID()}`;
	const check = async (transactionRid?: string) => {
		const missingDatasetRid = "ri.foundry.main.dataset.missing-checker-dataset";
		const response = await post("/build2/api/staleness/check", { datasets: [{ datasetRid, branchId, transactionRid }, { datasetRid: missingDatasetRid }] });
		if (!response) throw new Error("Unhandled staleness check");
		expect(response.status).toBe(200);
		const { datasets } = await response.json();
		expect(datasets).toHaveLength(2);
		expect(datasets[1]).toEqual({ datasetRid: missingDatasetRid, branchId: "master", latestTransactionRid: null, isStale: true });
		return datasets[0];
	};
	const now = new Date().toISOString();
	const committed = { rid: crypto.randomUUID(), datasetRid, branchId, status: "COMMITTED" as const, type: "SNAPSHOT" as const, startedAt: now, closedAt: now };
	const open = { ...committed, rid: crypto.randomUUID(), status: "OPEN" as const, closedAt: null };
	transactions.push(committed, open);
	try {
		expect(await check(committed.rid)).toMatchObject({ latestTransactionRid: committed.rid, isStale: false });
		expect(await check(open.rid)).toMatchObject({ latestTransactionRid: committed.rid, isStale: true });
		expect(await check()).toMatchObject({ latestTransactionRid: committed.rid, isStale: true });
	} finally {
		transactions.splice(transactions.indexOf(open), 1);
		transactions.splice(transactions.indexOf(committed), 1);
	}
	expect(await check(committed.rid)).toMatchObject({ latestTransactionRid: null, isStale: true });
});

test("compare expected dataset versions with committed branch heads", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const head = datasetHead(datasetRid);
	if (!head) throw new Error("Missing seeded flights transaction");
	const response = await post("/ai-fde/api/staleness/check", { datasets: [{ datasetRid, transactionRid: head.rid }, { datasetRid, transactionRid: "older" }] });
	if (!response) throw new Error("Unhandled staleness check");
	expect(response.status).toBe(200);
	expect((await response.json()).datasets.map((item: { latestTransactionRid: string; isStale: boolean }) => [item.latestTransactionRid, item.isStale])).toEqual([[head.rid, false], [head.rid, true]]);
});
