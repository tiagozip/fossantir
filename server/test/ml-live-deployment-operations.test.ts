import { expect, test } from "bun:test";
import { kvGet } from "../db";
import * as store from "../lib/store";
import type { Service } from "../router";
import service, { liveDeployment, statusOf } from "../services/foundry-ml-live";
import inference from "../services/foundry-ml-live-inference";
import executor from "../services/function-executor";
import { getFunctionRecord } from "../services/function-registry";
import models, { settleTraining } from "../services/models";

const base = "/foundry-ml-live/api";
const createPath = "/foundry-ml-live/api/deployment";
const serviceCall = async (target: Service, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await target.handle({ req: new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), method, path: url.pathname, url, body: async () => payload });
	expect(response).toBeDefined();
	return { status: response!.status, value: response!.status === 204 ? null : await response!.json() };
};

const call = (method: string, suffix: string, payload?: unknown) =>
	serviceCall(service, method, suffix === "/deployment" ? createPath : `${base}${suffix}`, payload);

test("direct deployments share live inference state and index by model and version", async () => {
	const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
	const version = `ri.models.main.model-version.${crypto.randomUUID()}`;
	const ontologyRid = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	const created = await call("POST", "/deployment", { parentRid: modelRid, targetModelVersion: { modelRid, modelVersionRid: version }, runtimeConfiguration: { minReplicas: 2 }, metadata: { direct: { modelBranch: "main" }, type: "direct" }, ontologyRid });
	expect(created.status).toBe(200);
	const rid = created.value.liveRid;
	expect((await call("GET", `/deployment/${rid}/parent`)).value.parentRid).toBe(modelRid);
	expect((await call("GET", `/deployment/${rid}/current`)).value.modelVersionRid).toBe(version);
	expect((await call("GET", `/deployment/${rid}/runtime-configuration`)).value.minReplicas).toBe(2);
	expect((await call("GET", `/deployment/${rid}/metadata`)).value.direct.modelBranch).toBe("main");
	expect((await call("GET", `/deployment/model/${modelRid}`)).value.deployments.map((d: { liveRid: string }) => d.liveRid)).toContain(rid);
	expect((await call("GET", `/deployment/model/${modelRid}/${version}`)).value.liveRid).toBe(rid);
	expect((await call("GET", `/deployment/${rid}/alias`)).value.alias).toBe("Live deployment");
	expect((await call("GET", `/deployment/${rid}/status`)).value.deploymentStatus.state).toBe("ACTIVE");
	expect((await call("GET", `/deployment/${rid}/status/v2`)).value.liveRid).toBe(rid);
	expect((await call("GET", `/deployment/${rid}/status/upgrade`)).value.generation).toBe(1);
	expect((await call("GET", `/deployment/${rid}/current/transform-api-v2`)).value.url).toContain(rid);
	expect((await call("GET", `/deployment/${rid}/current/transform-execution-api`)).value.modelVersionRid).toBe(version);
	expect((await call("PUT", `/deployment/${rid}/direct-deployment-metadata`, { runtimeConfiguration: { minReplicas: 4 }, label: "updated" })).status).toBe(204);
	expect((await call("GET", `/deployment/${rid}/runtime-configuration`)).value.minReplicas).toBe(4);
	expect((await call("GET", `/deployment/${rid}/metadata`)).value.label).toBe("updated");
	const nextVersion = `ri.models.main.model-version.${crypto.randomUUID()}`;
	expect((await call("PUT", `/deployment/${rid}/upgrade`, { targetModelVersion: { modelVersionRid: nextVersion } })).status).toBe(204);
	expect((await call("GET", `/deployment/${rid}/current`)).value.modelVersionRid).toBe(nextVersion);
	expect((await call("PUT", `/deployment/${rid}/upgrade/legacy`, { modelVersionRid: version })).status).toBe(204);
	expect((await call("GET", `/deployment/${rid}/current`)).value.modelVersionRid).toBe(version);
	expect((await call("POST", `/deployment/${rid}/force-refresh`)).status).toBe(204);
	expect((await call("POST", `/deployment/${rid}/start-build`)).status).toBe(204);
	const events = (await call("GET", `/deployment/${rid}/events?pageSize=2`)).value;
	expect(events.values).toHaveLength(2);
	expect(events.nextPageToken).toBe("2");
	expect((await call("GET", `/deployment/${rid}/events?pageSize=2&pageToken=2`)).value.values[0].type).toBe("UPGRADE");
	expect((await call("PUT", `/deployment/${rid}/disable`)).status).toBe(204);
	expect((await call("GET", `/deployment/${rid}/status`)).value.deploymentStatus.state).toBe("DISABLED");
	const startedAt = Date.now();
	expect((await call("POST", `/deployment/${rid}/start`)).status).toBe(204);
	const started = liveDeployment(rid)!;
	expect(started.scalingUntil).toBeGreaterThan(startedAt);
	expect(started.replicas).toBe(4);
	expect((await call("GET", `/deployment/${rid}/status`)).value.deploymentStatus.state).toBe(statusOf(started) === "SCALING" ? "STARTING" : "ACTIVE");
	expect((await call("DELETE", `/deployment/${rid}`)).status).toBe(204);
	expect((await call("GET", `/deployment/model/${modelRid}`)).value.deployments).toEqual([]);
});

test("legacy deployment, codegen lookup, and branch function publication use the deployment store", async () => {
	const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
	const ontologyRid = `ri.ontology.main.ontology.${crypto.randomUUID()}`;
	const created = await call("POST", "/deployment/legacy", { modelRid, modelBranch: "experiment", ontologyRid, name: "Branch serving" });
	const rid = created.value.liveRid;
	const apiName = `predict${crypto.randomUUID().replaceAll("-", "")}`;
	expect((await call("PUT", `/deployment/${rid}/codegen-api-name?apiName=${apiName}`)).status).toBe(204);
	expect((await call("GET", `/deployment/${rid}/alias`)).value.alias).toBe(apiName);
	expect((await call("GET", `/deployment/codegen-api-name/${ontologyRid}/${apiName}`)).value.liveRid).toBe(rid);
	expect((await call("GET", `/deployment/codegen-deployments/${ontologyRid}`)).value.liveRids).toContain(rid);
	expect((await call("POST", "/deployment/codegen-metadata", [rid])).value[rid].codegenApiName).toBe(apiName);
	const createdFunction = await call("POST", "/deployment/function", { modelRid, modelBranch: "experiment", displayName: "Prediction", apiName, ontologyBinding: ontologyRid, isRowWise: true });
	expect(createdFunction.status).toBe(200);
	const branch = `/deployment/model/${modelRid}/branch/experiment/function`;
	expect((await call("GET", branch)).value.functionRid).toBe(createdFunction.value.functionRid);
	expect(getFunctionRecord(createdFunction.value.functionRid)?.displayName).toBe("Prediction");
	const updated = await call("PUT", `/deployment/model/${modelRid}/branch/experiment/function`, { displayName: "Updated prediction", isRowWise: false });
	expect(updated.value.functionVersion).not.toBe(createdFunction.value.functionVersion);
	expect((await call("GET", branch)).value.isRowWise).toBe(false);
	expect(getFunctionRecord(updated.value.functionRid)?.displayName).toBe("Updated prediction");
	const execution = await serviceCall(executor, "POST", `/function-executor/api/functions/${updated.value.functionRid}/versions/${updated.value.functionVersion}/execute`, { parameters: { input: { rows: [{ score: 7 }] } } });
	expect(execution.value.executionResult.success.returnValue.rows[0].score).toBe(7);
	let saved: { entries: Array<[string, unknown]> } | undefined;
	for (let attempt = 0; attempt < 20; attempt++) {
		saved = await kvGet<{ entries: Array<[string, unknown]> }>("foundry-ml-live", "deployments");
		if (saved?.entries.some(([savedRid]) => savedRid === rid)) break;
		await Bun.sleep(10);
	}
	expect(saved?.entries.some(([savedRid]) => savedRid === rid)).toBe(true);
	expect((await call("GET", `/deployment/${rid}/events`)).value.values.some((e: { type: string }) => e.type === "FUNCTION_PUBLISHED")).toBe(true);
	expect((await call("DELETE", `/deployment/${rid}`)).status).toBe(204);
});

test("a Conjure direct deployment serves a trained model and refreshes its binding", async () => {
	const modelRid = `ri.models.main.model.${crypto.randomUUID()}`;
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	store.resources.push({ rid: datasetRid, name: "deployment-training", type: "dataset", parent: "ri.compass.main.folder.root", createdBy: "test", createdAt: time, updatedAt: time, schema: { fields: [{ name: "x", type: "DOUBLE" }, { name: "target", type: "DOUBLE" }] } });
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({ rid: transactionRid, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: time, closedAt: time });
	const content = `x,target\n${Array.from({ length: 12 }, (_, index) => `${index},${index * 3 + 2}`).join("\n")}\n`;
	store.files.push({ datasetRid, transactionRid, path: "training.csv", sizeBytes: content.length, content });
	const studio = (await serviceCall(models, "POST", "/models/api/studio", { name: "Deployment studio" })).value.modelStudio;
	const config = (await serviceCall(models, "POST", `/models/api/studio/${studio.rid}/config`, { name: "Regression" })).value.config;
	await serviceCall(models, "POST", `/models/api/studio/${studio.rid}/config/${config.rid}`, { trainerId: "ri.models..trainer.tabular-regression", workerConfig: { inputs: { trainingData: { dataset: { rid: datasetRid, columnMapping: { target_column: ["target"], feature_columns: ["x"] } } } }, outputs: { model: { model: { modelRid } } }, customConfig: {} } });
	await serviceCall(models, "POST", `/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, {});
	await settleTraining();
	const run = (await serviceCall(models, "GET", `/models/api/studio/${studio.rid}/config/${config.rid}/runs`)).value.runs[0];
	const created = await call("POST", "/deployment", { parentRid: modelRid, targetModelVersion: { modelRid, modelVersionRid: run.modelVersionRid }, metadata: { direct: { modelBranch: "master" }, type: "direct" } });
	const rid = created.value.liveRid;
	const prediction = await serviceCall(inference, "POST", `/foundry-ml-live/api/inference/transform/${rid}/v2`, { rows: [{ x: 4 }] });
	expect(prediction.value.output.predictions[0]).toBeCloseTo(14, 0);
	await call("POST", `/deployment/${rid}/force-refresh`);
	expect((await call("GET", `/deployment/${rid}/current`)).value.modelVersionRid).toBe(run.modelVersionRid);
	await call("DELETE", `/deployment/${rid}`);
});
