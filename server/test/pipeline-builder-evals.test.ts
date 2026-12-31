import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { now, resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });
const call = async (path: string, body: unknown) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 const response = await dispatch(new Request(url, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)}), url, url.pathname);
 expect(response?.status).toBe(200);
 return response?.json();
};

test("evaluability checks schema and evaluator references and jobspec writes persist", async () => {
 const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 resources.push({rid, type: "dataset", name: "Eval input", parent: null, createdBy: "test", createdAt: now(), updatedAt: now()});
 schemas.push({datasetRid: rid, branchId: "master", fields: [{name: "amount", type: "DOUBLE", nullable: false}]});
 const pipeline = {transforms: [{id: "select", transformId: "select", arguments: {input: rid, columns: ["amount"]}}]};
 const valid = await call("/builder/evals/check-evaluable", {requests: [{evaluationId: "sum", pipeline, evaluators: {score: {transformId: "select"}}}]});
 expect(valid.results[0].result.type).toBe("success");
 expect(valid.results[0].result.success.evaluators.score.transformId).toBe("select");
 const invalid = await call("/builder/evals/check-evaluable", {requests: [{pipeline: {transforms: [{id: "bad", transformId: "select", arguments: {input: rid, columns: ["missing"]}}]}}]});
 expect(invalid.results[0].result.type).toBe("transformErrors");
 expect(invalid.results[0].result.transformErrors.transforms.bad.error.errors[0].type).toBe("missingColumn");
 const badEvaluator = await call("/builder/evals/check-evaluable", {pipeline, evaluators: {score: {transformId: "unknown"}}});
 expect(badEvaluator.results[0].result.type).toBe("evaluatorErrors");
 const created = await call("/pipelines-v2/create", {name: "Evaluation pipeline"});
 const pipelineRid = created.pipeline.rid;
 const jobspec = {pipeline, evaluators: {score: {transformId: "select"}}};
 const saved = await call("/builder/evals/put-evaluation-jobspec", {pipelineRid, evaluationId: "sum", jobspec});
 expect(saved).toEqual({pipelineRid, evaluationId: "sum"});
 const state = await kvGet<{pipelines: Record<string, {evaluationJobspecs: Record<string, unknown>}>}>("eddie", "pipeline-state");
 expect(state?.pipelines[pipelineRid].evaluationJobspecs.sum).toEqual(jobspec);
});
