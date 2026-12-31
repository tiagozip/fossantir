import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { schemas } from "../lib/store";
import service from "../services/foundryml-evaluation-config";

const objective = `ri.foundry-ml-objectives.main.objective.${crypto.randomUUID()}`;
const call = async (method: string, template: string, payload: unknown = {}, params: Record<string, string> = {}) => {
	const path = template.replace(/\{([^}]+)\}/g, (_, name) => encodeURIComponent(params[name] ?? objective));
	const url = new URL(`http://localhost/foundry-ml/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	expect(response).toBeDefined();
	return response as Response;
};

const request = (name: string) => ({ locator: { type: "pythonLocator", pythonLocator: { module: "metrics", name, condaPackageDependencyRequest: { condaPackageName: "metrics", version: "1" } } }, params: [] });
const upgrade = { params: [], evaluatorUpgrade: { type: "python", python: { condaVersion: "2" } } };

test("evaluator versions and both archive routes change stored state", async () => {
	const created = await (await call("POST", "/evaluations/v1/objective/{objectiveRid}/evaluators", request("first"))).json();
	const params = { objectiveEvaluatorId: created.locator.id, objectiveEvaluatorVersion: "1" };
	const upgraded = await (await call("POST", "/evaluations/v1/objective/{objectiveRid}/evaluators/{objectiveEvaluatorId}/versions", upgrade, params)).json();
	expect(upgraded.locator.version).toBe(2);
	const get = () => call("GET", "/evaluations/v1/objective/{objectiveRid}/evaluators/{objectiveEvaluatorId}/versions/{objectiveEvaluatorVersion}", {}, params);
	expect((await (await get()).json()).evaluator.locator.pythonLocator.name).toBe("first");
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluators/{objectiveEvaluatorId}/versions/{objectiveEvaluatorVersion}/archive?archive=true", {}, params)).status).toBe(204);
	expect((await (await get()).json()).versionMetadata.archived).toBe(true);
	params.objectiveEvaluatorVersion = "2";
	expect((await (await get()).json()).versionMetadata.archived).toBe(false);
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluators/{objectiveEvaluatorId}/archive?archive=true", {}, params)).status).toBe(204);
	expect((await (await get()).json()).evaluatorMetadata.archived).toBe(true);
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluators/{objectiveEvaluatorId}/archive?archive=false", {}, params)).status).toBe(204);
	expect((await (await get()).json()).evaluatorMetadata.archived).toBe(false);
});

test("list evaluators filters objectives and paginates persisted versions", async () => {
	const rid = `ri.foundry-ml-objectives.main.objective.${crypto.randomUUID()}`;
	const other = `ri.foundry-ml-objectives.main.objective.${crypto.randomUUID()}`;
	const list = (query = "") => call("GET", `/evaluations/v1/objective/{objectiveRid}/evaluators${query}`, {}, { objectiveRid: rid });
	expect(await (await list()).json()).toEqual({ objectiveEvaluators: [], nextPageToken: null });
	const create = (objectiveRid: string, name: string) => call("POST", "/evaluations/v1/objective/{objectiveRid}/evaluators", request(name), { objectiveRid });
	const first = await (await create(rid, "accuracy")).json();
	const second = await (await create(rid, "precision")).json();
	await create(other, "unrelated");
	const page = await (await list("?pageSize=1")).json();
	expect(page.objectiveEvaluators).toEqual([first]);
	expect(page.nextPageToken).toBe("1");
	const next = await (await list(`?pageSize=1&pageToken=${page.nextPageToken}`)).json();
	expect(next.objectiveEvaluators).toEqual([second]);
	expect(next.nextPageToken).toBeNull();
	const upgraded = await (await call("POST", "/evaluations/v1/objective/{objectiveRid}/evaluators/{objectiveEvaluatorId}/versions", upgrade, { objectiveRid: rid, objectiveEvaluatorId: first.locator.id })).json();
	const listed = await (await list()).json();
	expect(listed.objectiveEvaluators).toEqual([first, upgraded, second]);
});

test("all configuration operations read and mutate versioned evaluation state", async () => {
	const config = { evaluationTypespec: { type: "exampleEvaluationTypespec", exampleEvaluationTypespec: { actualFields: [{ name: "target", type: "DOUBLE" }] } } };
	const first = await (await call("POST", "/evaluations/v1/objective/{objectiveRid}/configuration", config)).json();
	const second = await (await call("POST", "/evaluations/v1/objective/{objectiveRid}/configuration", { metric: "f1" })).json();
	expect(second.versionMetadata.versionId).toBe(first.versionMetadata.versionId + 1);
	expect((await (await call("GET", "/evaluations/v1/objective/{objectiveRid}/evaluation")).json())).toMatchObject({ metric: "f1" });
	expect((await (await call("GET", "/evaluations/v1/objective/{objectiveRid}/evaluation/{versionId}", {}, { versionId: String(first.versionMetadata.versionId) })).json())).toMatchObject(config);
	await call("POST", "/evaluations/v1/objective/{objectiveRid}/configuration", config);
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "target", type: "DOUBLE", nullable: false }] });
	const dataConfig = { evaluationDataLocator: { type: "datasetAndBranch", datasetAndBranch: { datasetRid, branchName: "master" } } };
	const compat = () => call("POST", "/evaluations/v1/objective/{objectiveRid}/evaluation-data/compatibility", dataConfig);
	expect(await (await compat()).json()).toEqual({ compatible: true, reasons: [] });
	const schema = schemas.find((entry) => entry.datasetRid === datasetRid);
	if (!schema) throw new Error("test schema missing");
	schema.fields[0].type = "STRING";
	expect(await (await compat()).json()).toEqual({ compatible: false, reasons: ["incompatible type: target"] });
	const data = await (await call("POST", "/evaluations/v1/objective/{objectiveRid}/evaluation-data", dataConfig)).json();
	expect((await (await call("GET", "/evaluations/v1/objective/{objectiveRid}/evaluation-data")).json())).toEqual([data]);
	const locator = { submissionRid: "submission-one", evaluationDataConfigId: data.evaluationDataConfigId };
	const requests = [
		"/evaluations/v1/objective/{objectiveRid}/evaluation-pipelines/inference/batchGet",
		"/evaluations/v1/objective/{objectiveRid}/evaluation-pipelines/inference/batchGet/v2",
		"/evaluations/v1/objective/{objectiveRid}/evaluation-pipelines/metrics/batchGet",
		"/evaluations/v1/objective/{objectiveRid}/evaluation-pipelines/metrics/batchGet/v2",
	];
	for (const path of requests) {
		const metrics = path.includes("/metrics/");
		const requested = metrics ? { ...locator, objectiveEvaluatorLocator: { id: "evaluator-one", version: 1 } } : locator;
		const result = await (await call("POST", path, { locators: [requested] })).json();
		expect(result.pipelines).toHaveLength(1);
		expect(result.pipelines[0].locator).toEqual(requested);
		expect(result.pipelines[0].pipeline.generation).toBe(1);
	}
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluation/transformProfiles", { executorMemory: "2g" })).status).toBe(204);
	const pipeline = async () => (await (await call("POST", requests[0], { locators: [locator] })).json()).pipelines[0].pipeline;
	expect((await pipeline()).sparkProfiles).toEqual({ executorMemory: "2g" });
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluationDataConfig/{evaluationDataConfigId}/rerun", {}, { evaluationDataConfigId: data.evaluationDataConfigId })).status).toBe(204);
	expect((await pipeline()).generation).toBe(2);
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluationPipelineConfiguration", { schedule: "daily" })).status).toBe(204);
	expect(await (await call("GET", "/evaluations/v1/objective/{objectiveRid}/evaluationPipelineConfiguration")).json()).toEqual({ schedule: "daily" });
	const persisted = await kvGet<{ entries: Array<[string, { sparkProfiles: unknown }]> }>("foundryml-evaluation-config", "state");
	expect(persisted?.entries.find(([rid]) => rid === objective)?.[1].sparkProfiles).toEqual({ executorMemory: "2g" });
	expect((await call("DELETE", "/evaluations/v1/objective/{objectiveRid}/evaluation-data/{configLocator}", {}, { configLocator: data.evaluationDataConfigId })).status).toBe(204);
	expect((await (await call("GET", "/evaluations/v1/objective/{objectiveRid}/evaluation-data")).json())).toEqual([]);
	expect((await call("POST", requests[0], { locators: [locator] })).status).toBe(404);
	expect((await call("PUT", "/evaluations/v1/objective/{objectiveRid}/evaluationDataConfig/{evaluationDataConfigId}/rerun", {}, { evaluationDataConfigId: data.evaluationDataConfigId })).status).toBe(404);
});
