import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";

await loadServices();

registerExtraSeed();

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" || method === "DELETE" ? undefined : JSON.stringify(data ?? {}) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(path);
	return response;
};

const initial = { type: "initial", identifier: "ri.foundry.main.dataset.orders:master" };

test("custom computations return dataset rows and job cancellation changes status", async () => {
	const owner = `ri.contour.main.analysis.${crypto.randomUUID()}`;
	const submission = await (await call(`/results/owning-rid/${owner}/jobs`, "POST", { descriptionToCompute: initial, limit: 2 })).json();
	const id = submission.succeeded.jobId;
	const jobPath = `/results/v2/owning-rid/${owner}/jobs/${id}`;
	const result = await (await call(jobPath)).json();
	expect(result.latitudeResult.resultSize).toBe(2);
	const stream = await call(`${jobPath}/stream`);
	expect(stream.headers.get("content-type")).toBe("application/octet-stream");
	expect((await stream.json()).results[0]).toEqual([1, 2]);
	expect(await (await call(`${jobPath}/status`)).json()).toEqual({ type: "succeeded", succeeded: { jobId: id } });
	expect((await call(`/results/v2/jobs/${id}/cancel`, "POST")).status).toBe(200);
	expect(await (await call(`${jobPath}/status`)).json()).toEqual({ type: "canceled", canceled: { jobId: id } });
	expect((await call(`${jobPath}/stream`)).status).toBe(404);
	const custom = await (await call(`/results/v2/owning-rid/${owner}/compute-custom`, "POST", { descriptionToCompute: initial, limit: 3 })).json();
	const batch = await (await call("/results/v2/batch/cancel-jobs", "POST", { jobIds: [custom.jobSucceeded.jobId, "missing"] })).json();
	expect(batch.cancelledJobIds).toEqual([custom.jobSucceeded.jobId]);
	expect((await call(`/results/v2/owning-rid/wrong/jobs/${id}`)).status).toBe(404);
	const statuses = await (await call("/results/jobs/status", "POST", { jobIds: [id, custom.jobSucceeded.jobId, "missing"] })).json();
	expect(statuses[id]).toEqual({ type: "canceled", canceled: { jobId: id } });
	expect(statuses[custom.jobSucceeded.jobId].type).toBe("canceled");
	expect(statuses.missing).toBeNull();
});

test("board results compute real counts, return cached result keys, and cancel scoped jobs", async () => {
	const ref = await (await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders", refName: "results" })).json();
	const base = `/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}`;
	const computation = await (await call(`${base}/compute`, "POST", {})).json();
	const id = computation.main.jobSucceeded.jobId;
	const result = await (await call(`/results/v2/refs/${ref.id.rid}/jobs/${id}`)).json();
	expect(result.latitudeResult.results).toEqual([[24]]);
	expect((await (await call(`/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/result/main`, "POST", {})).json()).results).toEqual([[24]]);
	expect((await call(`${base}/result/nonexistent`, "POST", {})).status).toBe(404);
	const added = await (await call(`/refs/${ref.id.rid}/nodes?parentNodeId=${ref.head.id}`, "POST", { boardType: "table", boardState: {}, parameters: {} })).json();
	for (const version of ["", "v2/"]) {
		const customPath = `/results/${version}v2/refs/${ref.id.rid}/nodes/${added.ref.head.id}/compute-custom`;
		const custom = await (await call(customPath, "POST", { descriptionToCompute: { type: "parentPlaceholder" }, customResultKey: "five-rows", limit: 5 })).json();
		const customResult = await (await call(`/results/v2/refs/${ref.id.rid}/jobs/${custom.jobSucceeded.jobId}`)).json();
		expect(customResult.latitudeResult.results[0]).toEqual([1, 2, 3, 4, 5]);
		const keyed = await (await call(`/results/v2/refs/${ref.id.rid}/nodes/${added.ref.head.id}/result/five-rows`, "POST", {})).json();
		expect(keyed.results[0]).toEqual([1, 2, 3, 4, 5]);
		const rowsPath = version ? `/results/v2/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/compute-from-board` : `/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/compute-from-board`;
		const rows = await (await call(rowsPath, "POST", { descriptionToCompute: initial, resultQueryLimit: 4 })).json();
		expect((await (await call(`/results/v2/refs/${ref.id.rid}/jobs/${rows.jobSucceeded.jobId}`)).json()).latitudeResult.resultSize).toBe(4);
		const aggregatePath = version ? `/results/v2/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/aggregate` : `/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/aggregate`;
		const aggregate = await (await call(aggregatePath, "POST", { setDescription: initial, aggregates: [{ alias: "count", type: "COUNT" }] })).json();
		const aggregateResult = await (await call(`/results/v2/refs/${ref.id.rid}/jobs/${aggregate.jobSucceeded.jobId}`)).json();
		expect(aggregateResult.latitudeResult.results).toEqual([[24]]);
	}
	const independent = await (await call(`/results/v2/refs/${ref.id.rid}/nodes/${added.ref.head.id}/compute`, "POST", {})).json();
	const independentId = independent.main.jobSucceeded.jobId;
	expect((await call(`${base}/cancel`, "DELETE")).status).toBe(200);
	expect(await (await call(`/results/v2/owning-rid/${ref.id.rid}/jobs/${id}/status`)).json()).toEqual({ type: "canceled", canceled: { jobId: id } });
	expect((await call(`/streaming-results/owning-rid/${ref.id.rid}/jobs/${id}/stream`)).status).toBe(404);
	expect(await (await call(`/results/v2/refs/${ref.id.rid}/jobs/${independentId}/status`)).json()).toEqual({ type: "succeeded", succeeded: { jobId: independentId } });
	expect((await call(`${base}/result/main`, "POST", {})).status).toBe(404);
	expect((await call(`/results/v3/refs/${ref.id.rid}/nodes/no-such-node/cancel`, "DELETE")).status).toBe(404);
});

test("versioned result paths retain real job data", async () => {
	const owner = `ri.contour.main.analysis.${crypto.randomUUID()}`;
	const computed = await (await call(`/results/v3/owning-rid/${owner}/compute-custom`, "POST", { descriptionToCompute: initial, limit: 1 })).json();
	const id = computed.jobSucceeded.jobId;
	expect((await (await call(`/results/v3/owning-rid/${owner}/jobs/${id}`)).json()).latitudeResult.resultSize).toBe(1);
	const streamed = await call(`/results/v3/owning-rid/${owner}/jobs/${id}/stream`);
	expect(streamed.status).toBe(200);
	expect((await streamed.json()).results[0]).toEqual([1]);
	expect((await (await call(`/results/v3/refs/${owner}/jobs/${id}`)).json()).latitudeResult.resultSize).toBe(1);
	const ref = await (await call("/refs", "POST", { id: "ri.foundry.main.dataset.orders", refName: `v3-${crypto.randomUUID()}` })).json();
	const base = `/results/v3/refs/${ref.id.rid}/nodes/${ref.head.id}`;
	const v2 = `/results/v2/v3/refs/${ref.id.rid}/nodes/${ref.head.id}`;
	const count = await (await call(`${base}/compute`, "POST", {})).json();
	expect((await (await call(`${base}/result/main`, "POST", {})).json()).results).toEqual([[24]]);
	expect((await (await call(`/results/v3/refs/${ref.id.rid}/jobs/${count.main.jobSucceeded.jobId}`)).json()).latitudeResult.results).toEqual([[24]]);
	const rows = await (await call(`${base}/compute-from-board`, "POST", { descriptionToCompute: initial, resultQueryLimit: 2 })).json();
	expect((await (await call(`/results/v3/refs/${ref.id.rid}/jobs/${rows.jobSucceeded.jobId}`)).json()).latitudeResult.resultSize).toBe(2);
	const added = await (await call(`/refs/${ref.id.rid}/nodes?parentNodeId=${ref.head.id}`, "POST", { boardType: "table", boardState: {}, parameters: {} })).json();
	for (const path of [`/results/v3/refs/${ref.id.rid}/nodes/${added.ref.head.id}/compute-custom`, `/results/v2/v3/refs/${ref.id.rid}/nodes/${added.ref.head.id}/compute-custom`]) {
		const custom = await (await call(path, "POST", { descriptionToCompute: { type: "parentPlaceholder" }, limit: 2 })).json();
		expect((await (await call(`/results/v3/refs/${ref.id.rid}/jobs/${custom.jobSucceeded.jobId}`)).json()).latitudeResult.resultSize).toBe(2);
	}
	for (const path of [`${v2}/aggregate`, `${v2}/compute-from-board`]) {
		const result = await (await call(path, "POST", { setDescription: initial, aggregates: [{ alias: "count", type: "COUNT" }], resultQueryLimit: 3 })).json();
		const completed = await (await call(`/results/v3/refs/${ref.id.rid}/jobs/${result.jobSucceeded.jobId}`)).json();
		if (path.endsWith("/aggregate")) expect(completed.latitudeResult.results).toEqual([[24]]);
		else {
			expect(completed.latitudeResult.resultSize).toBe(3);
			expect(completed.latitudeResult.results[0]).toEqual([1, 2, 3]);
		}
	}
	const uncancelled = await (await call(`/results/v3/owning-rid/${owner}/compute-custom`, "POST", { descriptionToCompute: initial, limit: 1 })).json();
	const uncancelledId = uncancelled.jobSucceeded.jobId;
	const batch = await (await call("/results/v3/batch/cancel-jobs", "POST", { jobIds: [id, "missing"] })).json();
	expect(batch.cancelledJobIds).toEqual([id]);
	expect((await call(`/results/v3/owning-rid/${owner}/jobs/${id}/stream`)).status).toBe(404);
	expect((await call(`/results/v3/owning-rid/${owner}/jobs/${uncancelledId}/stream`)).status).toBe(200);
	expect((await call(`/results/v3/jobs/${count.main.jobSucceeded.jobId}/cancel`, "POST")).status).toBe(200);
	expect((await call(`${base}/cancel`, "DELETE")).status).toBe(200);
});
