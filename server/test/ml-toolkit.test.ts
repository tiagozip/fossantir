import { afterAll, beforeAll, expect, test } from "bun:test";
import { pg } from "../db";
import { getJob } from "../lib/compute";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { mlExecutor, setMlExecutor, type MlExecutor } from "../lib/ml/executor";
import { parseSpec } from "../lib/ml/training";
import { setTrainingRunner } from "../lib/training-runner";
import {
	branches,
	files,
	now,
	resources,
	schemas,
	transactions,
} from "../lib/store";
import { stopWorkers, workerCount } from "../lib/ml/workers";
import { settleMlRuns } from "../services/ml-toolkit";
import { experimentNode } from "../services/model-studio-graphql";
import { settleTraining } from "../services/models";
import { dispatch, loadServices } from "../router";
import { fakeModal } from "./compute-fake-modal";

process.env.FOSSANTIR_ML_CUSTOM_PYTHON = "1";
await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};

const train = (body: Record<string, unknown>) =>
	call("/models/api/ml/train?wait=true", "POST", body);

const rng = (seed: number) => {
	let state = seed;
	return () => {
		state = (state * 1664525 + 1013904223) % 4294967296;
		return state / 4294967296;
	};
};

const tabular = () => {
	const next = rng(7);
	return Array.from({ length: 80 }, () => {
		const a = next() * 10;
		const group = ["x", "y", "z"][Math.floor(next() * 3)];
		return [a, group, a > 5 ? "high" : "low", a * 2 + (group === "x" ? 1 : 0)];
	});
};

const tabularData = { columns: ["a", "group", "label", "value"], rows: tabular() };

const created: string[] = [];

beforeAll(async () => {
	process.env.FOSSANTIR_COMPUTE_POLL_MS = "10";
	await setTrainingRunner("local");
});

afterAll(async () => {
	await setTrainingRunner("local");
	await pg`delete from kv where namespace = 'ml-toolkit'`;
	await pg`delete from kv where namespace = 'models' and key = 'studio'`;
	for (let i = buildRuns.length - 1; i >= 0; i--)
		if (created.includes(buildRuns[i].datasetRid)) buildRuns.splice(i, 1);
	await saveBuildRuns();
});

test("sklearn classification trains, stores artifacts through the data proxy and predicts", async () => {
	const result = await train({
		name: "iris-like",
		spec: {
			framework: "sklearn",
			task: "tabular-classification",
			target: "label",
			features: ["a", "group"],
		},
		data: tabularData,
	});
	expect(result.status).toBe(200);
	expect(result.value.error ?? result.value.status).toBe("SUCCEEDED");
	expect(result.value.metrics.accuracy).toBeGreaterThan(0.85);
	const { modelRid, modelVersionRid } = result.value;

	const prediction = await call(`/models/api/models/${modelRid}/predict`, "POST", {
		rows: [
			{ a: 9.5, group: "x" },
			{ a: 0.5, group: "q" },
		],
	});
	expect(prediction.value.predictions).toEqual(["high", "low"]);
	expect(prediction.value.probabilities[0].high).toBeGreaterThan(0.5);

	const noProbabilities = await call(`/models/api/models/${modelRid}/predict`, "POST", {
		rows: [{ a: 9.5, group: "x" }],
		probabilities: false,
	});
	expect(noProbabilities.value.probabilities).toBeUndefined();

	const schema = await call(`/models/api/ml/versions/${modelVersionRid}/schema`);
	expect(schema.value.adapter).toBe("python");
	expect(schema.value.inputs.map((item: { name: string }) => item.name)).toEqual(["a", "group"]);
	expect(schema.value.outputs[1].labels).toEqual(["high", "low"]);

	const metadata = await call(`/models/api/ml/versions/${modelVersionRid}/metadata`);
	expect(metadata.value.framework).toBe("sklearn");
	expect(metadata.value.estimator).toBe("RandomForestClassifier");
	expect(metadata.value.libraries.sklearn).toBeString();

	const artifact = await call(`/models/api/ml/versions/${modelVersionRid}/artifact`);
	const paths = artifact.value.files.map((item: { path: string }) => item.path);
	expect(paths).toContain("model.joblib");
	expect(paths).toContain("manifest.json");
	const url = new URL(`http://localhost${artifact.value.files[0].url}`);
	const served = await dispatch(new Request(url), url, url.pathname);
	expect(served?.status).toBe(200);
	expect((await served?.arrayBuffer())?.byteLength).toBe(artifact.value.files[0].sizeBytes);

	const versions = await call(`/models/api/models/${modelRid}/versions`);
	expect(versions.value.values).toHaveLength(1);
	expect(versions.value.values[0].framework).toBe("sklearn");

	const second = await train({
		modelRid,
		spec: {
			framework: "sklearn",
			task: "tabular-classification",
			target: "label",
			features: ["a"],
			estimator: "LogisticRegression",
		},
		data: tabularData,
	});
	expect(second.value.error ?? second.value.status).toBe("SUCCEEDED");
	const after = await call(`/models/api/models/${modelRid}/versions`);
	expect(after.value.values).toHaveLength(2);
	const refs = after.value.values.map((item: { artifactRef: { datasetRid: string; transactionRid: string } }) => item.artifactRef);
	expect(refs[0].datasetRid).toBe(refs[1].datasetRid);
	expect(refs[0].transactionRid).not.toBe(refs[1].transactionRid);

	const pinned = await call(`/models/api/models/${modelRid}/predict`, "POST", {
		modelVersionRid,
		rows: [{ a: 9.5, group: "x" }],
	});
	expect(pinned.value.modelVersionRid).toBe(modelVersionRid);
}, 120_000);

test("xgboost classification and lightgbm regression", async () => {
	const classifier = await train({
		spec: {
			framework: "xgboost",
			task: "tabular-classification",
			target: "label",
			features: ["a", "group"],
		},
		data: tabularData,
	});
	expect(classifier.value.error ?? classifier.value.status).toBe("SUCCEEDED");
	expect(classifier.value.metrics.accuracy).toBeGreaterThan(0.85);
	const labels = await call(`/models/api/models/${classifier.value.modelRid}/predict`, "POST", {
		rows: [{ a: 9, group: "y" }, { a: 1, group: "z" }],
	});
	expect(labels.value.predictions).toEqual(["high", "low"]);

	const regressor = await train({
		spec: {
			framework: "lightgbm",
			task: "tabular-regression",
			target: "value",
			features: ["a", "group"],
		},
		data: tabularData,
	});
	expect(regressor.value.error ?? regressor.value.status).toBe("SUCCEEDED");
	expect(regressor.value.metrics.r2).toBeGreaterThan(0.8);
	const values = await call(`/models/api/models/${regressor.value.modelRid}/predict`, "POST", {
		rows: [{ a: 8, group: "x" }],
	});
	expect(values.value.predictions[0]).toBeGreaterThan(12);
	expect(values.value.predictions[0]).toBeLessThan(21);
}, 180_000);

test("text classification and embeddings with sklearn", async () => {
	const rows = [
		...Array.from({ length: 12 }, (_, i) => [`great product, loved it number ${i}`, "pos"]),
		...Array.from({ length: 12 }, (_, i) => [`terrible quality, broke quickly ${i}`, "neg"]),
	];
	const data = { columns: ["review", "sentiment"], rows };
	const classifier = await train({
		spec: {
			framework: "sklearn",
			task: "text-classification",
			target: "sentiment",
			textColumn: "review",
		},
		data,
	});
	expect(classifier.value.error ?? classifier.value.status).toBe("SUCCEEDED");
	const predicted = await call(`/models/api/models/${classifier.value.modelRid}/predict`, "POST", {
		rows: [{ review: "loved it, great" }, { review: "terrible and broke" }],
	});
	expect(predicted.value.predictions).toEqual(["pos", "neg"]);

	const embedder = await train({
		spec: {
			framework: "sklearn",
			task: "embeddings",
			textColumn: "review",
			params: { dimensions: 6 },
		},
		data,
	});
	expect(embedder.value.error ?? embedder.value.status).toBe("SUCCEEDED");
	const vectors = await call(`/models/api/models/${embedder.value.modelRid}/predict`, "POST", {
		rows: [{ review: "great product" }, { review: "terrible product" }],
	});
	expect(vectors.value.predictions).toHaveLength(2);
	expect(vectors.value.predictions[0]).toHaveLength(6);
	const schema = await call(`/models/api/ml/versions/${embedder.value.modelVersionRid}/schema`);
	expect(schema.value.outputs[0]).toMatchObject({ name: "embedding", type: "vector", dimensions: 6 });
}, 180_000);

test("image classification with sklearn on raw pixel grids", async () => {
	const next = rng(3);
	const image = (bright: boolean) => ({
		pixels: Array.from({ length: 8 }, () =>
			Array.from({ length: 8 }, () =>
				Math.floor((bright ? 170 : 0) + next() * 80),
			),
		),
	});
	const rows = Array.from({ length: 30 }, (_, i) => [image(i % 2 === 0), i % 2 === 0 ? "bright" : "dark"]);
	const result = await train({
		spec: {
			framework: "sklearn",
			task: "image-classification",
			target: "kind",
			imageColumn: "picture",
			imageSize: 8,
		},
		data: { columns: ["picture", "kind"], rows },
	});
	expect(result.value.error ?? result.value.status).toBe("SUCCEEDED");
	expect(result.value.metrics.accuracy).toBeGreaterThan(0.9);
	const predicted = await call(`/models/api/models/${result.value.modelRid}/predict`, "POST", {
		rows: [{ picture: image(true) }, { picture: image(false) }],
	});
	expect(predicted.value.predictions).toEqual(["bright", "dark"]);
}, 180_000);

const adapterSource = `
import json
import os


def train(data, params, out_dir):
    columns = data["columns"]
    index = columns.index(params["column"])
    values = [row[index] for row in data["rows"]]
    mean = sum(values) / len(values)
    with open(os.path.join(out_dir, "weights.json"), "w") as handle:
        json.dump({"mean": mean}, handle)
    return {"mean": mean}


def load(directory):
    with open(os.path.join(directory, "weights.json")) as handle:
        return json.load(handle)


def predict(model, rows):
    return [row["x"] - model["mean"] for row in rows]


def api():
    return {
        "inputs": [{"name": "x", "type": "double", "required": True}],
        "outputs": [{"name": "prediction", "type": "double"}],
    }


def metadata():
    return {"description": "centers a column"}
`;

test("custom python adapter trains with its own entrypoint and serves predictions", async () => {
	const result = await train({
		spec: {
			framework: "custom",
			task: "tabular-regression",
			adapterSource,
			params: { column: "v" },
		},
		data: { columns: ["v"], rows: [[2], [4], [6]] },
	});
	expect(result.value.error ?? result.value.status).toBe("SUCCEEDED");
	expect(result.value.metrics.mean).toBe(4);
	const predicted = await call(`/models/api/models/${result.value.modelRid}/predict`, "POST", {
		rows: [{ x: 10 }, { x: 1 }],
	});
	expect(predicted.value.predictions).toEqual([6, -3]);
	const schema = await call(`/models/api/ml/versions/${result.value.modelVersionRid}/schema`);
	expect(schema.value.inputs[0].name).toBe("x");
	const metadata = await call(`/models/api/ml/versions/${result.value.modelVersionRid}/metadata`);
	expect(metadata.value.description).toBe("centers a column");
}, 120_000);

test("uploaded adapter artifacts register a model version without training", async () => {
	const upload = await call("/models/api/ml/adapters", "POST", {
		name: "uploaded",
		spec: {
			task: "tabular-regression",
			inputs: [{ name: "x", type: "double", required: true }],
			outputs: [{ name: "prediction", type: "double" }],
		},
		files: {
			"adapter.py": adapterSource,
			"weights.json": { base64: Buffer.from('{"mean": 100}').toString("base64") },
		},
	});
	expect(upload.status).toBe(200);
	const predicted = await call(`/models/api/models/${upload.value.modelRid}/predict`, "POST", {
		rows: [{ x: 105 }],
	});
	expect(predicted.value.predictions).toEqual([5]);
	const artifact = await call(`/models/api/ml/versions/${upload.value.modelVersionRid}/artifact`);
	expect(artifact.value.files.map((item: { path: string }) => item.path).sort()).toEqual([
		"adapter.py",
		"manifest.json",
		"weights.json",
	]);

	const traversal = await call("/models/api/ml/adapters", "POST", {
		spec: { task: "tabular-regression" },
		files: { "adapter.py": adapterSource, "../escape.py": "x" },
	});
	expect(traversal.status).toBe(400);
	const missing = await call("/models/api/ml/adapters", "POST", {
		spec: { task: "tabular-regression" },
		files: { "weights.json": "{}" },
	});
	expect(missing.value.parameters.message).toContain("adapter.py");
}, 120_000);

test("invalid specs and data are rejected with a reason", async () => {
	const cases: [Record<string, unknown>, string][] = [
		[{ framework: "tensorflow", task: "tabular-regression" }, "framework must be"],
		[{ framework: "xgboost", task: "text-classification", textColumn: "a", target: "b" }, "does not support"],
		[{ framework: "sklearn", task: "tabular-regression" }, "needs a target column"],
		[{ framework: "sklearn", task: "embeddings" }, "needs a textColumn"],
		[{ framework: "sklearn", task: "tabular-regression", target: "value", packages: ["x; rm -rf"] }, "valid python package"],
		[{ framework: "sklearn", task: "tabular-regression", target: "value", validationFraction: 2 }, "validationFraction"],
		[{ framework: "custom", task: "tabular-regression" }, "adapterSource"],
		[{ framework: "transformers", task: "llm-finetune" }, "llm-finetune needs"],
	];
	for (const [spec, message] of cases) {
		const result = await train({ spec, data: tabularData });
		expect(result.status).toBe(400);
		expect(result.value.parameters.message).toContain(message);
	}
	const missingColumn = await train({
		spec: { framework: "sklearn", task: "tabular-regression", target: "nope" },
		data: tabularData,
	});
	expect(missingColumn.value.status).toBe("FAILED");
	expect(missingColumn.value.error).toContain('column "nope"');
	const noData = await train({
		spec: { framework: "sklearn", task: "tabular-regression", target: "value" },
	});
	expect(noData.status).toBe(400);
	const badEstimator = await train({
		spec: { framework: "sklearn", task: "tabular-regression", target: "value", estimator: "os.system" },
		data: tabularData,
	});
	expect(badEstimator.value.status).toBe("FAILED");
	expect(badEstimator.value.error).toContain("not supported");
	expect(() => parseSpec({ framework: "custom", task: "embeddings", adapterSource: "x" })).not.toThrow();
	delete process.env.FOSSANTIR_ML_CUSTOM_PYTHON;
	expect(() => parseSpec({ framework: "custom", task: "embeddings", adapterSource: "x" })).toThrow("disabled");
	process.env.FOSSANTIR_ML_CUSTOM_PYTHON = "1";
}, 120_000);

test("a failing python run is reported and a run can be canceled", async () => {
	const stuck: MlExecutor = {
		id: "stuck",
		run: (job) =>
			new Promise((_, reject) => {
				job.signal?.addEventListener("abort", () => reject(new Error("cancelled")));
			}),
	};
	const previous = mlExecutor();
	setMlExecutor(stuck);
	try {
		const started = await call("/models/api/ml/train", "POST", {
			spec: { framework: "sklearn", task: "tabular-regression", target: "value" },
			data: tabularData,
		});
		expect(started.value.status).toBe("RUNNING");
		expect(started.value.runner).toBe("stuck");
		const canceled = await call(`/models/api/ml/runs/${started.value.rid}/cancel`, "POST");
		expect(canceled.value.status).toBe("CANCELED");
		await settleMlRuns();
		const read = await call(`/models/api/ml/runs/${started.value.rid}`);
		expect(read.value.status).toBe("CANCELED");
		expect(read.value.modelVersionRid).toBeNull();
		const list = await call("/models/api/ml/runs");
		expect(list.value.runs.some((item: { rid: string }) => item.rid === started.value.rid)).toBe(true);
	} finally {
		setMlExecutor(previous);
	}
	const gpu = await train({
		spec: { framework: "transformers", task: "llm-finetune", textColumn: "t", gpu: true },
		data: { columns: ["t"], rows: [["hello"]] },
	});
	expect(gpu.value.status).toBe("FAILED");
	expect(gpu.value.error).toContain("gpu provider");
	const unknownRun = await call("/models/api/ml/runs/ri.models.main.ml-run.nope");
	expect(unknownRun.status).toBe(404);
}, 120_000);

test("framework catalog, finetune spec validation and trainer list", async () => {
	const catalog = await call("/models/api/ml/frameworks");
	expect(catalog.value.frameworks.map((item: { id: string }) => item.id)).toEqual([
		"sklearn",
		"xgboost",
		"lightgbm",
		"pytorch",
		"transformers",
		"custom",
	]);
	expect(catalog.value.adapters).toEqual(["python", "builtin"]);
	expect(catalog.value.executor).toBe("local-python");

	const tiny = await call("/models/api/ml/finetune-specs/validate", "POST", {
		textColumn: "text",
		params: { epochs: 1, lora: { r: 4 } },
	});
	expect(tiny.value.valid).toBe(true);
	expect(tiny.value.requiresGpu).toBe(false);
	expect(tiny.value.packages).toContain("peft");
	const big = await call("/models/api/ml/finetune-specs/validate", "POST", {
		messagesColumn: "messages",
		baseModel: "meta-llama/Llama-3.1-8B",
	});
	expect(big.value.requiresGpu).toBe(true);
	const invalid = await call("/models/api/ml/finetune-specs/validate", "POST", {});
	expect(invalid.status).toBe(400);
	expect(invalid.value.valid).toBe(false);

	const trainers = await call("/models/api/studio/trainers");
	const ids = trainers.value.map((item: { id: string }) => item.id);
	expect(ids).toContain("ri.models..trainer.autogluon_tabular_regression");
	expect(ids).toContain("ri.models..trainer.xgboost-tabular-classification");
	expect(ids).toContain("ri.models..trainer.hf-lm-finetuning");
	const regression = trainers.value.find(
		(item: { id: string }) => item.id === "ri.models..trainer.autogluon_tabular_regression",
	);
	expect(typeof regression.customConfigSchema).toBe("string");
	const schema = JSON.parse(regression.customConfigSchema);
	expect(schema.properties.eval_metric.default).toBe("mean_squared_error");
	expect(regression.inputs.input_df.type.dataset.columnsTypeSpecs.target_column.isTarget).toBe(true);
	const llm = trainers.value.find(
		(item: { id: string }) => item.id === "ri.models..trainer.hf-lm-finetuning",
	);
	expect(llm.type).toBe("LLM_FINETUNING");
	expect(llm.inputs.input_df.type.dataset.columnsTypeSpecs.messages.optional).toBe(true);
	const defaults = await call("/models/api/studio/default-trainers");
	expect(defaults.value.TABULAR_REGRESSION).toBe("ri.models..trainer.tabular-regression");
});

const seedDataset = (name: string, header: string[], rows: unknown[][]) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const ts = now();
	const txn = `ri.foundry-catalog.main.transaction.${name}`;
	const csv = `${[header, ...rows].map((row) => row.join(",")).join("\n")}\n`;
	resources.push({ rid, name, type: "dataset", parent: null, createdBy: "test", createdAt: ts, updatedAt: ts });
	branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${name}`, datasetRid: rid, parentBranchId: null, createdAt: ts });
	transactions.push({ rid: txn, datasetRid: rid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: ts, closedAt: ts });
	files.push({ path: "data.csv", datasetRid: rid, transactionRid: txn, sizeBytes: csv.length, content: csv });
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: header.map((column) => ({
			name: column,
			type: ["label", "review"].includes(column) ? "STRING" : "DOUBLE",
			nullable: false,
		})),
	});
	return rid;
};

const studioRun = async (trainerId: string, workerConfig: unknown, resources: unknown = { cpu: "1", memory: "4G" }) => {
	const studio = await call("/models/api/studio", "POST", { name: "ml studio" });
	const studioRid = studio.value.modelStudio.rid as string;
	created.push(studioRid);
	const config = await call(`/models/api/studio/${studioRid}/config`, "POST", { name: "cfg" });
	const configRid = config.value.config.modelStudioConfigRid as string;
	await call(`/models/api/studio/${studioRid}/config/${configRid}`, "POST", {
		trainerId,
		workerConfig,
		resources,
		changelog: "ml",
	});
	const launched = await call(`/models/api/studio/${studioRid}/config/${configRid}/launch/v2`, "POST", {});
	await settleTraining();
	const runs = await call(`/models/api/studio/${studioRid}/runs`);
	return runs.value.runs.find((item: { rid: string }) => item.rid === launched.value.rid);
};

const workerConfig = (rid: string, mapping: Record<string, string[]>, modelRid: string, customConfig: unknown = {}) => ({
	name: "ml",
	inputs: {
		input_df: {
			type: "dataset",
			dataset: { rid, columnMapping: mapping, ignoreColumns: [], selectColumns: [] },
		},
	},
	outputs: { model: { type: "model", model: { modelRid } } },
	customConfig,
});

test("model studio launches python trainers from the client config shape", async () => {
	const dataset = seedDataset(
		"ml_toolkit_studio",
		["a", "b", "value", "label"],
		Array.from({ length: 40 }, (_, i) => {
			const a = (i * 7) % 11;
			const b = (i * 3) % 5;
			return [a, b, 2 * a + 3 * b + 1, a + b > 7 ? "high" : "low"];
		}),
	);
	const modelRid = "ri.models.main.model.ml-studio-xgb";
	const run = await studioRun(
		"ri.models..trainer.xgboost-tabular-classification",
		{
			...workerConfig(dataset, { target_column: ["label"] }, modelRid, {
				estimator: "XGBClassifier",
				params: { n_estimators: 30 },
			}),
			inputs: {
				input_df: {
					type: "dataset",
					dataset: {
						rid: dataset,
						columnMapping: { target_column: ["label"] },
						ignoreColumns: ["value"],
						selectColumns: [],
					},
				},
			},
		},
	);
	expect(run.status).toBe("SUCCEEDED");
	expect(run.modelRid).toBe(modelRid);
	expect(run.metrics.accuracy).toBeGreaterThan(0.8);
	expect(run.runner).toBe("local-python");
	const prediction = await call(`/models/api/models/${modelRid}/predict`, "POST", {
		rows: [{ a: 10, b: 4 }, { a: 0, b: 0 }],
	});
	expect(prediction.value.predictions).toEqual(["high", "low"]);
	const version = await call(`/models/api/models/${modelRid}/versions`);
	expect(version.value.values[0].framework).toBe("xgboost");
	expect(run.experimentRid).toStartWith("ri.models.main.experiment.");
	const listed = await call("/models/api/experiments/list", "POST", { modelRid });
	const logged = listed.value.experiments.find((item: { rid: string }) => item.rid === run.experimentRid);
	expect(logged.status.type).toBe("succeeded");
	expect(logged.summaryMetrics).toContain("accuracy");
	expect(logged.seriesMetadata.map((item: { name: string }) => item.name)).toContain("accuracy");
	expect(logged.artifacts.map((item: { name: string }) => item.name)).toContain("metrics");
	expect(logged.parameters.find((item: { name: string }) => item.name === "estimator").value.string).toBe("XGBClassifier");
	const read = await call("/models/api/experiments/series/read/v2", "POST", {
		experiments: [run.experimentRid],
		series: { accuracy: [{ pageSize: 10, offset: 0 }] },
	});
	const points = read.value.experiments[run.experimentRid].series.accuracy.paginatedSeries.series.doubleV1.series;
	expect(points[0].value).toBe(run.metrics.accuracy);
	const node = experimentNode(run.modelVersionRid);
	expect(node?.rid).toBe(run.experimentRid);
	expect(node?.status.__typename).toBe("ModelExperimentStatus_Succeeded");

	const regression = await studioRun(
		"ri.models..trainer.sklearn-tabular-regression",
		workerConfig(dataset, { target_column: ["value"], feature_columns: ["a", "b"] }, "ri.models.main.model.ml-studio-sk", {
			estimator: "Ridge",
		}),
	);
	expect(regression.status).toBe("SUCCEEDED");
	expect(regression.metrics.r2).toBeGreaterThan(0.99);

	const gpuRun = await studioRun(
		"ri.models..trainer.hf-lm-finetuning",
		workerConfig(dataset, { text_column: ["label"] }, "ri.models.main.model.ml-studio-llm"),
		{ cpu: "4", memory: "32G", gpu: { type: "A10" } },
	);
	expect(gpuRun.status).toBe("FAILED");
	expect(gpuRun.error).toContain("gpu provider");

	const badTarget = await studioRun(
		"ri.models..trainer.sklearn-tabular-regression",
		workerConfig(dataset, { target_column: ["missing"] }, "ri.models.main.model.ml-studio-bad"),
	);
	expect(badTarget.status).toBe("FAILED");
	expect(badTarget.error).toContain('column "missing"');
}, 240_000);

test("the builtin typescript learners still go through the adapter interface", async () => {
	const dataset = seedDataset(
		"ml_toolkit_builtin",
		["a", "target"],
		Array.from({ length: 20 }, (_, i) => [i, 3 * i + 2]),
	);
	const modelRid = "ri.models.main.model.ml-builtin";
	const run = await studioRun(
		"ri.models..trainer.autogluon_tabular_regression",
		workerConfig(dataset, { target_column: ["target"] }, modelRid),
	);
	expect(run.status).toBe("SUCCEEDED");
	const versions = await call(`/models/api/models/${modelRid}/versions`);
	const versionRid = versions.value.values[0].modelVersionRid;
	expect(versions.value.values[0].adapter).toBe("builtin");
	const schema = await call(`/models/api/ml/versions/${versionRid}/schema`);
	expect(schema.value.adapter).toBe("builtin");
	expect(schema.value.inputs[0].name).toBe("a");
	const prediction = await call(`/models/api/models/${modelRid}/predict`, "POST", {
		rows: [{ a: 10 }],
	});
	expect(prediction.value.predictions[0]).toBeCloseTo(32, 0);
	const artifact = await call(`/models/api/ml/versions/${versionRid}/artifact`);
	expect(artifact.value.files).toEqual([]);
});

test("training goes through the compute provider when the training runner is remote or a gpu is requested", async () => {
	const modal = fakeModal();
	try {
		await setTrainingRunner("modal");
		const before = modal.jobs.size;
		const remote = await train({
			spec: {
				framework: "sklearn",
				task: "tabular-classification",
				target: "label",
				features: ["a", "group"],
			},
			data: tabularData,
		});
		expect(remote.value.error ?? remote.value.status).toBe("SUCCEEDED");
		expect(remote.value.runner).toBe("modal");
		expect(remote.value.metrics.accuracy).toBeGreaterThan(0.85);
		expect(modal.jobs.size).toBeGreaterThan(before);
		const job = await getJob(remote.value.computeJobId);
		expect(job?.provider).toBe("modal");
		expect(job?.workload).toBe("training");
		const prediction = await call(`/models/api/models/${remote.value.modelRid}/predict`, "POST", {
			rows: [{ a: 9.5, group: "x" }],
		});
		expect(prediction.value.predictions).toEqual(["high"]);
		const version = await call(`/models/api/models/${remote.value.modelRid}/versions`);
		expect(version.value.values[0].runner).toBe("modal");

		await setTrainingRunner("local");
		const gpu = await train({
			spec: {
				framework: "sklearn",
				task: "tabular-regression",
				target: "value",
				features: ["a"],
				gpu: true,
			},
			data: tabularData,
		});
		expect(gpu.value.error ?? gpu.value.status).toBe("SUCCEEDED");
		expect(gpu.value.runner).toBe("modal");
		const gpuJob = await getJob(gpu.value.computeJobId);
		expect(gpuJob?.resources.gpu?.type).toBe("T4");

		await setTrainingRunner("modal");
		const failing = await train({
			spec: { framework: "sklearn", task: "tabular-regression", target: "value", estimator: "os.system" },
			data: tabularData,
		});
		expect(failing.value.status).toBe("FAILED");
		expect(failing.value.error).toContain("modal job failed");
	} finally {
		modal.restore();
		await setTrainingRunner("local");
	}
}, 240_000);

test("predictions reuse a pooled worker per model version and respect the idle, count and memory limits", async () => {
	const train1 = await train({
		spec: { framework: "sklearn", task: "tabular-regression", target: "value", features: ["a"] },
		data: tabularData,
	});
	const train2 = await train({
		spec: { framework: "sklearn", task: "tabular-regression", target: "value", features: ["a"], estimator: "Ridge" },
		data: tabularData,
	});
	const predict = async (modelRid: string) =>
		(await call(`/models/api/models/${modelRid}/predict`, "POST", { rows: [{ a: 4 }] })).value;
	stopWorkers();
	process.env.FOSSANTIR_ML_WORKERS = "1";
	const first = await predict(train1.value.modelRid);
	expect(first.predictions[0]).toBeGreaterThan(5);
	expect(workerCount()).toBe(1);
	const started = performance.now();
	for (let i = 0; i < 5; i++) await predict(train1.value.modelRid);
	expect((performance.now() - started) / 5).toBeLessThan(500);
	expect(workerCount()).toBe(1);
	const second = await predict(train2.value.modelRid);
	expect(second.predictions[0]).toBeCloseTo(8.5, 0);
	expect(workerCount()).toBe(1);
	const again = await predict(train1.value.modelRid);
	expect(again.predictions).toEqual(first.predictions);

	process.env.FOSSANTIR_ML_WORKER_IDLE_MS = "200";
	await predict(train1.value.modelRid);
	await Bun.sleep(600);
	expect(workerCount()).toBe(0);
	delete process.env.FOSSANTIR_ML_WORKER_IDLE_MS;

	process.env.FOSSANTIR_ML_WORKER_MEMORY_MB = "1";
	const capped = await call(`/models/api/models/${train1.value.modelRid}/predict`, "POST", { rows: [{ a: 4 }] });
	await Bun.sleep(1500);
	expect(workerCount()).toBe(0);
	expect([200, 400]).toContain(capped.status);
	delete process.env.FOSSANTIR_ML_WORKER_MEMORY_MB;
	const recovered = await predict(train1.value.modelRid);
	expect(recovered.predictions).toEqual(first.predictions);
	delete process.env.FOSSANTIR_ML_WORKERS;
	stopWorkers();
}, 240_000);

test("a model that needs a gpu to predict runs its predictions on the compute provider", async () => {
	const modal = fakeModal();
	try {
		const trained = await train({
			spec: {
				framework: "sklearn",
				task: "tabular-classification",
				target: "label",
				features: ["a", "group"],
				servingGpu: true,
			},
			data: tabularData,
		});
		expect(trained.value.error ?? trained.value.status).toBe("SUCCEEDED");
		const before = modal.jobs.size;
		const prediction = await call(`/models/api/models/${trained.value.modelRid}/predict`, "POST", {
			rows: [{ a: 9.5, group: "x" }, { a: 0.5, group: "y" }],
		});
		expect(prediction.status).toBe(200);
		expect(prediction.value.predictions).toEqual(["high", "low"]);
		expect(prediction.value.probabilities[0].high).toBeGreaterThan(0.5);
		expect(modal.jobs.size).toBe(before + 1);
		expect([...modal.jobs.values()].at(-1)?.job.resources.gpu?.type).toBe("T4");
		const metadata = await call(`/models/api/ml/versions/${trained.value.modelVersionRid}/metadata`);
		expect(metadata.value.servingGpu).toBe(true);
	} finally {
		modal.restore();
	}
}, 240_000);

const heavy = process.env.FOSSANTIR_ML_HEAVY === "1" ? test : test.skip;

heavy("pytorch tabular and cnn models train and predict", async () => {
	const regression = await train({
		spec: {
			framework: "pytorch",
			task: "tabular-regression",
			target: "value",
			features: ["a", "group"],
			params: { epochs: 150, hidden: [16] },
		},
		data: tabularData,
	});
	expect(regression.value.error ?? regression.value.status).toBe("SUCCEEDED");
	const predicted = await call(`/models/api/models/${regression.value.modelRid}/predict`, "POST", {
		rows: [{ a: 5, group: "y" }],
	});
	expect(Math.abs(predicted.value.predictions[0] - 10)).toBeLessThan(3);

	const classifier = await train({
		spec: {
			framework: "pytorch",
			task: "tabular-classification",
			target: "label",
			features: ["a", "group"],
		},
		data: tabularData,
	});
	expect(classifier.value.metrics.accuracy).toBeGreaterThan(0.8);
}, 600_000);

heavy("transformers text classification, embeddings and a tiny llm fine-tune", async () => {
	const rows = [
		...Array.from({ length: 8 }, (_, i) => [`good great fine ${i}`, "pos"]),
		...Array.from({ length: 8 }, (_, i) => [`bad awful poor ${i}`, "neg"]),
	];
	const data = { columns: ["text", "label"], rows };
	const classifier = await train({
		spec: { framework: "transformers", task: "text-classification", target: "label", textColumn: "text", params: { epochs: 1 } },
		data,
	});
	expect(classifier.value.error ?? classifier.value.status).toBe("SUCCEEDED");
	const predicted = await call(`/models/api/models/${classifier.value.modelRid}/predict`, "POST", {
		rows: [{ text: "good" }],
	});
	expect(["pos", "neg"]).toContain(predicted.value.predictions[0]);

	const embedder = await train({
		spec: { framework: "transformers", task: "embeddings", textColumn: "text" },
		data,
	});
	expect(embedder.value.error ?? embedder.value.status).toBe("SUCCEEDED");
	const vectors = await call(`/models/api/models/${embedder.value.modelRid}/predict`, "POST", {
		rows: [{ text: "good" }],
	});
	expect(vectors.value.predictions[0].length).toBeGreaterThan(1);

	const llm = await train({
		spec: { framework: "transformers", task: "llm-finetune", textColumn: "text", params: { epochs: 1, batchSize: 4, maxSteps: 3 } },
		data,
	});
	expect(llm.value.error ?? llm.value.status).toBe("SUCCEEDED");
	expect(llm.value.metrics.steps).toBe(3);
	const completion = await call(`/models/api/models/${llm.value.modelRid}/predict`, "POST", {
		rows: [{ prompt: "good" }],
		maxNewTokens: 4,
	});
	expect(completion.value.predictions[0]).toBeString();
}, 900_000);
