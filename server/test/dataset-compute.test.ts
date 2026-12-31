import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { files } from "../lib/store";
import compute from "../services/dataset-compute";
import history from "../services/dataset-history";

registerExtraSeed();
const rid = "ri.foundry.main.dataset.orders";
const initial = {
	type: "initialwithtransaction",
	identifier: `${rid}:master`,
	transaction: "ri.foundry-catalog.main.transaction.orders-1",
};
const run = async (descriptionToCompute: unknown) => {
	const url = new URL(
		`http://localhost/contour/api/results/v3/owning-rid/${rid}/compute-custom`,
	);
	const created = await compute.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ descriptionToCompute, limit: 1000 }),
	});
	const body = await created?.json();
	if (!created?.ok) return { status: created?.status, body };
	const resultUrl = new URL(
		`http://localhost/contour/api/results/v3/owning-rid/${rid}/jobs/${body.jobId}`,
	);
	const response = await compute.handle({
		req: new Request(resultUrl),
		url: resultUrl,
		path: resultUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	return { status: response?.status, body: await response?.json() };
};

test("sort orders numerically instead of lexically", async () => {
	const result = await run({
		type: "orderBy",
		parent: initial,
		columns: [{ identifier: "order_id" }],
		sortDirection: { order_id: "DESCENDING" },
	});
	expect(result.status).toBe(200);
	expect(result.body.latitudeResult.results[0]).toEqual(
		Array.from({ length: 24 }, (_, i) => 24 - i),
	);
});

test("filter accepts the client numeric string and returns the matching row", async () => {
	const result = await run({
		type: "filter",
		setToFilter: initial,
		filters: [
			{
				"@class": "latitude.api.filters.ColumnEqualsConstantFilter",
				column: { identifier: "order_id" },
				mode: "EQUALS",
				value: "12",
			},
		],
	});
	expect(result.status).toBe(200);
	expect(result.body.latitudeResult.resultSize).toBe(1);
	expect(result.body.latitudeResult.results[0]).toEqual([12]);
});

test("unsupported operations fail instead of returning unchanged data", async () => {
	expect((await run({ type: "join", parent: initial })).status).toBe(400);
});

test("compute-custom evaluates through the bounded query preview", async () => {
	const file = files.find((item) => item.datasetRid === rid && item.path.endsWith(".csv"));
	if (!file) throw new Error("missing orders csv");
	const original = file.content;
	file.content = `${original.trimEnd()}\n1001,1,1,shipped,1,1.00,2026-10-13T00:00:00Z\n`;
	try {
		const result = await run({
			type: "orderBy",
			parent: initial,
			columns: [{ identifier: "order_id" }],
			sortDirection: { order_id: "DESCENDING" },
		});
		expect(result.status).toBe(200);
		expect(result.body.latitudeResult.results[0][0]).toBe(1001);
	} finally {
		file.content = original;
	}
});

test("history returns a selectable secured transaction", async () => {
	const url = new URL("http://localhost/monocle/api/transaction/history");
	const response = await history.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ rid, branch: "master", pageSize: 3 }),
	});
	const data = await response?.json();
	expect(data.history).toHaveLength(1);
	expect(data.history[0].dataChange.securedTransaction.transaction.status).toBe(
		"COMMITTED",
	);
	expect(data.pageToken).toBeNull();
});
