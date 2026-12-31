import { afterAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { commitToBranch } from "../lib/code-repo";
import { now, resources } from "../lib/store";
import { stopWorkers } from "../lib/ml/workers";
import { dispatch, loadServices } from "../router";

const previousCustom = process.env.FOSSANTIR_ML_CUSTOM_PYTHON;
process.env.FOSSANTIR_ML_CUSTOM_PYTHON = "1";
await loadServices();
afterAll(() => {
	stopWorkers();
	if (previousCustom === undefined) delete process.env.FOSSANTIR_ML_CUSTOM_PYTHON;
	else process.env.FOSSANTIR_ML_CUSTOM_PYTHON = previousCustom;
});
const call = async (path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, { method: payload === undefined ? "GET" : "POST", body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, body: await response.json() };
};
const source = `import json
import os

def train(data, params, out_dir):
    mean = sum(row[0] for row in data["rows"]) / len(data["rows"])
    with open(os.path.join(out_dir, "weights.json"), "w") as handle:
        json.dump({"mean": mean}, handle)
    return {"mean": mean}

def load(directory):
    with open(os.path.join(directory, "weights.json")) as handle:
        return json.load(handle)

def predict(model, rows):
    return [row["x"] - model["mean"] for row in rows]

def api():
    return {"inputs": [{"name": "x", "type": "double", "required": True}], "outputs": [{"name": "prediction", "type": "double"}]}
`;

test("trains and publishes a model adapter from an immutable Python repository revision", async () => {
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	resources.push({ rid: repositoryRid, name: "Python model adapter", type: "code-repository", parent: null, createdBy: "test", createdAt: now(), updatedAt: now() });
	const first = await commitToBranch(repositoryRid, "master", "add trainer", new Map([["model/adapter.py", source]]));
	await commitToBranch(repositoryRid, "master", "change prediction", new Map([["model/adapter.py", source.replace('row["x"] - model["mean"]', 'row["x"] + model["mean"]')]]));
	const request = { repositorySource: { repositoryRid, ref: first.hash, path: "model/adapter.py" }, spec: { framework: "custom", task: "tabular-regression" }, data: { columns: ["x"], rows: [[2], [4], [6]] } };
	const trained = await call("/models/api/ml/train?wait=true", request);
	expect(trained.status).toBe(200);
	expect(trained.body.error ?? trained.body.status).toBe("SUCCEEDED");
	expect(trained.body.repositorySource).toEqual({ repositoryRid, commitHash: first.hash, path: "model/adapter.py" });
	expect(trained.body.metrics.mean).toBe(4);
	const { modelRid, modelVersionRid } = trained.body;
	const predicted = await call(`/models/api/models/${modelRid}/predict`, { modelVersionRid, rows: [{ x: 10 }, { x: 1 }] });
	expect(predicted.status).toBe(200);
	expect(predicted.body.predictions).toEqual([6, -3]);
	const artifact = await call(`/models/api/ml/versions/${modelVersionRid}/artifact`);
	expect(artifact.body.files.map((file: any) => file.path)).toContain("weights.json");
	const schema = await call(`/models/api/ml/versions/${modelVersionRid}/schema`);
	expect(schema.body.inputs[0].name).toBe("x");
	const versions = await call(`/models/api/models/${modelRid}/versions`);
	expect(versions.body.values.map((version: any) => version.rid)).toContain(modelVersionRid);
	const persisted = await kvGet<any[]>("ml-toolkit", "runs");
	expect(persisted?.find((run) => run.rid === trained.body.rid)?.repositorySource.commitHash).toBe(first.hash);
	const second = await call("/models/api/ml/train?wait=true", { ...request, modelRid, repositorySource: { ...request.repositorySource, ref: "master" } });
	expect(second.body.error ?? second.body.status).toBe("SUCCEEDED");
	expect(second.body.modelVersionRid).not.toBe(modelVersionRid);
	expect((await call(`/models/api/models/${modelRid}/predict`, { modelVersionRid: second.body.modelVersionRid, rows: [{ x: 10 }] })).body.predictions).toEqual([14]);
	expect((await call(`/models/api/models/${modelRid}/predict`, { modelVersionRid, rows: [{ x: 10 }] })).body.predictions).toEqual([6]);
	const invalid = await call("/models/api/ml/train?wait=true", { ...request, repositorySource: { ...request.repositorySource, ref: "missing" } });
	expect(invalid.status).toBe(400);
	expect(invalid.body.parameters.message).toContain("ref does not exist");
}, 60000);
