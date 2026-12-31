import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";

const call = async (path: string, body?: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }), url, url.pathname);
	expect(response).toBeDefined();
	if (!response) throw new Error("missing response");
	return response;
};
type PreviewResponse = { result: { success: { result: { success: { results: { dataset: { tabular: { rows: unknown[][] } } } } } } } };
const rowsOf = (data: PreviewResponse) => data.result.success.result.success.results.dataset.tabular.rows;

test("PreviewService executes dataset and graph previews and persists job results", async () => {
	registerExtraSeed();
	await loadServices();
	const warmed = await call("/preview/warm");
	expect(warmed.status).toBe(204);
	const dataset = await call("/preview/dataset-preview", { datasetRid: "ri.foundry.main.dataset.orders", branch: { type: "main", main: {} }, rowLimit: 2 });
	expect(dataset.status).toBe(200);
	const data = await dataset.json();
	expect(rowsOf(data)).toHaveLength(2);
	expect(rowsOf(data)[0].slice(0, 5)).toEqual([1, 1, 3, 1, 129]);
	const jobId = data.result.success.jobId;
	const stored = await kvGet<{ result: unknown }>("eddie-preview-jobs", jobId);
	expect(stored?.result).toEqual(data.result.success.result);
	const result = await call("/preview/result", { jobId });
	expect(result.status).toBe(200);
	expect((await result.json()).result).toEqual(data.result.success.result);
	const status = await call("/preview/status", { jobIds: [jobId, "missing"] });
	expect(status.status).toBe(200);
	expect(await status.json()).toEqual({ [jobId]: data.result.success.result });
	const pipeline = { transforms: [], targets: [{ id: "out", datasetRid: "unused", source: { type: "dataset", dataset: { rid: "ri.foundry.main.dataset.orders" } } }] };
	for (const path of ["/preview/request-v5", "/preview/request-v6"]) {
		const graph = await call(path, { pipeline, nodeToPreview: { type: "target", target: "out" }, rowLimit: 3 });
		expect(graph.status).toBe(200);
		expect(rowsOf(await graph.json())).toHaveLength(3);
	}
	const inputDataset = { type: "dataset", dataset: { rid: "ri.foundry.main.dataset.orders" } };
	const evaluation = {
		type: "eddie",
		eddie: { subgraphLocator: { inputs: {}, outputs: { type: "single", single: { type: "transform", transform: { id: "sorted", outputId: "dataset" } } } }, evaluators: [], outputColumns: [] },
	};
	const evaluationRequest = {
		pipeline: { targets: [], transforms: [{ id: "sorted", transformId: "sort", arguments: { dataset: inputDataset, sorting: { type: "sort", sort: { columns: [{ columnName: "order_id", direction: "DESCENDING" }] } } } }] },
		evaluation: { evaluation, runtimeParameters: { inputMappings: {}, branch: { type: "main", main: {} } } },
		nodeToPreview: { type: "datasetTarget", datasetTarget: {} }, rowLimit: 2,
	};
	const evaluated = await call("/preview/request-evaluation", evaluationRequest);
	expect(evaluated.status).toBe(200);
	const evaluatedData = await evaluated.json();
	const rows = rowsOf(evaluatedData);
	expect(rows).toHaveLength(2);
	expect(Number(rows[0][0])).toBeGreaterThan(Number(rows[1][0]));
	expect((await (await call("/preview/result", { jobId: evaluatedData.result.success.jobId })).json()).result).toEqual(evaluatedData.result.success.result);
	const unsupported = await call("/preview/request-evaluation", { ...evaluationRequest, evaluation: { ...evaluationRequest.evaluation, evaluation: { ...evaluation, eddie: { ...evaluation.eddie, evaluators: [{ type: "untyped", untyped: {} }] } } } });
	expect(unsupported.status).toBe(400);
	const otherUser = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
	await userContext.run(otherUser, async () => {
		expect((await call("/preview/result", { jobId })).status).toBe(404);
		expect(await (await call("/preview/status", { jobIds: [jobId] })).json()).toEqual({});
		expect((await call("/preview/cancel", { jobId })).status).toBe(404);
	});
	const cancelled = await call("/preview/cancel", { jobId });
	expect(cancelled.status).toBe(204);
	expect((await kvGet<{ result: unknown }>("eddie-preview-jobs", jobId))?.result).toEqual({ type: "error", error: { type: "cancelled", cancelled: {} } });
	const after = await call("/preview/result", { jobId });
	expect((await after.json()).result).toEqual({ type: "error", error: { type: "cancelled", cancelled: {} } });
	const missing = await call("/preview/result", { jobId: "missing" });
	expect(missing.status).toBe(404);
	const invalid = await call("/preview/dataset-preview", { datasetRid: "ri.foundry.main.dataset.orders", rowLimit: -1 });
	expect(invalid.status).toBe(400);
});
