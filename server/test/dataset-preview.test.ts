import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { registerExtraSeed } from "../lib/seed-extra";
import { branches, dataDir, files, schemas, transactions } from "../lib/store";
import { duckdb } from "../query/connections";
import { quoteString } from "../query/sql";
import contour from "../services/contour";
import preview from "../services/dataset-preview";

registerExtraSeed();

const request = async (
	suffix = "",
	branch = "master",
	datasetRid = "ri.foundry.main.dataset.orders",
) => {
	const url = new URL(
		`http://localhost/contour/api/dataset-preview/v2/${datasetRid}/branches/${branch}/async${suffix}`,
	);
	return preview.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
};

test("preview returns the seeded orders as typed rows and named fields", async () => {
	const response = await request();
	expect(response?.status).toBe(200);
	const data = await response?.json();
	expect(data.type).toBe("success");
	expect(data.success.rows).toHaveLength(24);
	expect(
		data.success.foundryFields.map((field: { name: string }) => field.name),
	).toEqual([
		"order_id",
		"customer_id",
		"product_id",
		"quantity",
		"unit_price",
		"ordered_at",
		"status",
	]);
	expect(data.success.rows[0].slice(0, 5)).toEqual([1, 1, 3, 1, 129]);
	expect(data.success.isTruncated).toBe(false);
});

test("preview respects its byte budget", async () => {
	const response = await request("?bytesSizeLimit=100");
	const data = await response?.json();
	expect(data.success.isTruncated).toBe(true);
	expect(data.success.rows.length).toBeGreaterThan(0);
	expect(data.success.rows.length).toBeLessThan(24);
});

test("preview rejects missing branches and transactions", async () => {
	expect((await request("", "missing"))?.status).toBe(404);
	expect((await request("?endTransactionRid=missing"))?.status).toBe(404);
});

test("preview reads TSV, JSONL and Parquet dataset files and enforces bytesSizeLimit on contour route", async () => {
	const dir = mkdtempSync(join(dataDir, "preview-formats-"));
	try {
		const parquetFile = join(dir, "part-00000.parquet");
		await duckdb(
			`COPY (SELECT 10 AS id, 'alpha' AS label, true AS active UNION ALL SELECT 20 AS id, 'beta' AS label, false AS active) TO ${quoteString("duckdb", parquetFile)} (FORMAT PARQUET)`,
			[],
			[],
			undefined,
			dir,
		);
		const datasetRid = "ri.foundry.main.dataset.multi-format-preview";
		branches.push({
			id: "master",
			rid: "ri.foundry.main.branch.multi-format",
			datasetRid,
			parentBranchId: null,
			createdAt: "2026-11-05T00:00:00Z",
		});
		schemas.push({
			datasetRid,
			branchId: "master",
			fields: [
				{ name: "id", type: "INTEGER", nullable: false },
				{ name: "label", type: "STRING", nullable: false },
				{ name: "active", type: "BOOLEAN", nullable: false },
			],
		});
		const txnRid = "ri.foundry.main.transaction.multi-format-1";
		transactions.push({
			rid: txnRid,
			datasetRid,
			branchId: "master",
			status: "COMMITTED",
			type: "SNAPSHOT",
			startedAt: "2026-11-05T00:00:00Z",
			closedAt: "2026-11-05T00:00:01Z",
		});
		files.push(
			{
				path: "part-00000.parquet",
				location: relative(dataDir, parquetFile),
				datasetRid,
				transactionRid: txnRid,
				sizeBytes: 100,
				content: "",
				bytes: new Uint8Array(readFileSync(parquetFile)),
			},
			{
				path: "part-00001.tsv",
				datasetRid,
				transactionRid: txnRid,
				sizeBytes: 50,
				content: "id\tlabel\tactive\n30\tgamma\ttrue\n",
			},
			{
				path: "part-00002.jsonl",
				datasetRid,
				transactionRid: txnRid,
				sizeBytes: 50,
				content: '{"id":40,"label":"delta","active":false}\n',
			},
		);

		const fullRes = await request("", "master", datasetRid);
		const fullData = await fullRes?.json();
		expect(fullData.type).toBe("success");
		expect(fullData.success.isTruncated).toBe(false);
		expect(fullData.success.rows).toEqual([
			[10, "alpha", true],
			[20, "beta", false],
			[30, "gamma", true],
			[40, "delta", false],
		]);

		const contourUrl = new URL(
			`http://localhost/contour/api/dataset-preview/v2/${datasetRid}/branches/master/async?bytesSizeLimit=40`,
		);
		const limitedRes = await contour.handle({
			req: new Request(contourUrl),
			url: contourUrl,
			path: contourUrl.pathname,
			method: "GET",
			body: async () => ({}),
		});
		const limitedData = await limitedRes?.json();
		expect(limitedData.type).toBe("success");
		expect(limitedData.success.isTruncated).toBe(true);
		expect(limitedData.success.rows.length).toBeGreaterThan(0);
		expect(limitedData.success.rows.length).toBeLessThan(4);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
