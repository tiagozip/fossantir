import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { files, transactions } from "../lib/store";
import metrics from "../services/indirect-metric-values";

const call = async (path: string, reference: unknown) => {
	const url = new URL(`http://localhost/foundry-ml/api${path}`);
	const result = await metrics.handle({ path: url.pathname, method: "POST", url, req: new Request(url), body: async () => ({ type: "foundryDatasetFile", foundryDatasetFile: reference }) });
	if (!result) throw new Error(`Unhandled ${path}`);
	return result;
};

beforeAll(async () => { await loadServices(); });

test("indirect metric loaders resolve committed files and retain chart and binary payloads", async () => {
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const transactionRid = crypto.randomUUID();
	const stamp = new Date().toISOString();
	transactions.push({ rid: transactionRid, datasetRid, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", startedAt: stamp, closedAt: stamp });
	const charts = [
		["/metrics/indirect/v1/bar-chart", { series: [{ label: "precision", data: [{ x: "a", y: 0.9 }] }] }],
		["/metrics/indirect/v1/line-chart", { series: [{ label: "loss", data: [{ x: 1, y: 0.2 }] }] }],
		["/metrics/indirect/v1/time-series-chart", { series: [{ data: [{ x: stamp, y: 3 }] }] }],
		["/metrics/indirect/v1/legacy-chart", { plots: [], xAxis: { type: "linear" }, yAxis: { type: "logarithmic" } }],
	] as const;
	try {
		for (const [path, chart] of charts) {
			const content = JSON.stringify(chart);
			files.push({ datasetRid, transactionRid, path, content, sizeBytes: content.length });
			const reference = { datasetRid, transactionRid, path };
			const response = await call(path, reference);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(chart);
			const url = new URL(`http://localhost/foundry-ml/api${path}`);
			const routed = await dispatch(new Request(url, { method: "POST", body: JSON.stringify({ foundryDatasetFile: reference }) }), url, url.pathname);
			expect(routed?.status).toBe(200);
			expect(await routed?.json()).toEqual(chart);
			expect((await call(path, { ...reference, path: "missing" })).status).toBe(404);
		}
		const bytes = new Uint8Array([137, 80, 78, 71]);
		files.push({ datasetRid, transactionRid, path: "image.png", content: "", bytes, sizeBytes: bytes.length });
		const image = await call("/metrics/indirect/v1/image", { datasetRid, transactionRid, path: "image.png" });
		expect(image.status).toBe(200);
		expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
	} finally {
		for (let i = files.length - 1; i >= 0; i--) if (files[i].datasetRid === datasetRid) files.splice(i, 1);
		transactions.splice(transactions.findIndex(txn => txn.rid === transactionRid), 1);
	}
});
