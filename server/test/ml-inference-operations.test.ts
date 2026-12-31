import { expect, test } from "bun:test";
import { tableFromArrays, tableFromIPC, tableToIPC } from "apache-arrow";
import * as store from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("trained inference transforms rows, reports status and exposes telemetry", async () => {
	const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	store.resources.push({ rid: datasetRid, name: "training", type: "dataset", parent: "ri.compass.main.folder.0", createdBy: store.me.id, createdAt: time, updatedAt: time, schema: { fields: [{ name: "a", type: "DOUBLE" }, { name: "b", type: "DOUBLE" }, { name: "target", type: "DOUBLE" }] } });
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: time, closedAt: time });
	const content = `a,b,target\n${Array.from({ length: 20 }, (_, i) => `${i + 1},${i % 3},${2 * (i + 1) + i % 3}`).join("\n")}\n`;
	store.files.push({ datasetRid, transactionRid, path: "data.csv", sizeBytes: content.length, content });
	const studio = (await call("/models/api/studio", "POST", { name: "Inference test" })).data.modelStudio;
	const config = (await call(`/models/api/studio/${studio.rid}/config`, "POST", { name: "Regression" })).data.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", { trainerId: "ri.models..trainer.tabular-regression", workerConfig: { inputs: { trainingData: { dataset: { rid: datasetRid, columnMapping: { target_column: ["target"], feature_columns: ["a", "b"] } } } }, outputs: { model: { model: { modelRid } } }, customConfig: { presets: "medium_quality", metric: "mean_squared_error", time_limit: 7200 } } });
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {});
	await (await import("../services/models")).settleTraining();
	const run = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).data.runs[0];
	expect(run.status).toBe("SUCCEEDED");
	const created = await call("/foundry-ml-live/api/liveDeployments", "POST", { name: "Inference", modelRid });
	expect(created.data.modelVersionRid).toBe(run.modelVersionRid);
	const rid = created.data.liveDeploymentRid;
	const ledger = await call(`/foundry-ml-live/api/ledger/liveDeployment/${rid}/createAndSet`, "POST", { ledgerName: `inference-history-${crypto.randomUUID()}`, parentFolderRid: "ri.compass.main.folder.0", securityMarkings: [] });
	expect(ledger.status).toBe(200);
	const request = { rows: [{ a: 4, b: 2 }, { a: 7, b: 1 }] };
	const v1 = await call(`/foundry-ml-live/api/inference/transform/${rid}`, "POST", { requestData: request, requestParams: {} });
	expect(v1.data.responseData.predictions[0]).toBeCloseTo(10, 0);
	const recorded = store.files.find((file) => file.datasetRid === ledger.data.bufferDatasetRid);
	expect(JSON.parse(JSON.parse(String(recorded?.content)).output).predictions[0]).toBeCloseTo(10, 0);
	const variants = [
		`/foundry-ml-live/api/inference/transform/${rid}/v2`,
		`/foundry-ml-live/api/inference/transform/${rid}/debug`,
		`/foundry-ml-live/api/inference/transform/${rid}/function`,
		`/foundry-ml-live/api/inference/transform/${rid}/udf`,
	];
	for (const variant of variants) {
		const result = await call(variant, "POST", request);
		expect(result.status).toBe(200);
		expect(result.data.output.predictions[0]).toBeCloseTo(10, 0);
		expect(result.data.output.predictions[1]).toBeCloseTo(15, 0);
		if (variant.endsWith("/debug")) expect(result.data.flameGraph.children[0].rows).toBe(2);
	}
	const ontology = await call(`/foundry-ml-live/api/inference/ontology-transform/${rid}`, "POST", { input: request });
	expect(ontology.data.output.predictions[0]).toBeCloseTo(10, 0);
	expect((await call(`/foundry-ml-live/api/inference/status/health/${rid}`, "GET")).data.healthy).toBe(true);
	expect((await call(`/foundry-ml-live/api/inference/status/readiness/${rid}`, "GET")).data.ready).toBe(true);
	const meta = await call(`/foundry-ml-live/api/inference/telemetryMetadata/${rid}`, "GET");
	expect(meta.data.metrics.requestCount).toBe(6);
	expect(meta.data.telemetryContainer).toContain("telemetry-container");
	const metrics = await call(`/foundry-telemetry-service/api/containers/${meta.data.telemetryContainer}/sessions/${meta.data.currentTelemetrySession}/metrics/search`, "POST", {});
	expect(metrics.status).toBe(200);
	expect(metrics.data.matchingSeriesIds.length).toBeGreaterThan(0);
	const arrow = tableToIPC(tableFromArrays({ a: [4, 7], b: [2, 1] }), "stream");
	const arrowUrl = new URL(`http://localhost/foundry-ml-live/api/inference/transform/${rid}/arrow`);
	const arrowResponse = await dispatch(new Request(arrowUrl, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: arrow }), arrowUrl, arrowUrl.pathname);
	expect(arrowResponse?.status).toBe(200);
	if (!arrowResponse) throw new Error("missing arrow response");
	const out = tableFromIPC(new Uint8Array(await arrowResponse.arrayBuffer()));
	expect(out.getChild("prediction")?.get(0)).toBeCloseTo(10, 0);
	await call(`/foundry-ml-live/api/liveDeployments/${rid}/stop`, "POST");
	expect((await call(`/foundry-ml-live/api/inference/status/readiness/${rid}`, "GET")).data.ready).toBe(false);
	expect((await call(`/foundry-ml-live/api/inference/status/health/${rid}`, "GET")).data.healthy).toBe(false);
	expect((await call(`/foundry-ml-live/api/inference/transform/${rid}/v2`, "POST", request)).status).toBe(409);
});
