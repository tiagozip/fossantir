import { expect, test } from "bun:test";
import { getFunctionSource, functionVersionsOf } from "../services/function-registry";
import { files, transactions } from "../lib/store";
import service, { modelFunctions, modelUpdateFunctions } from "../services/foundryml-model-dataset";

const call = async (target: typeof service, method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	return (await target.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload })) as Response;
};

const dataset = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
const transaction = `ri.foundry-catalog.main.transaction.${crypto.randomUUID()}`;
const base = `/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1`;
const sectionPaths = [
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/inputDatasets`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/metadata`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/customMetadata`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/metricSets`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/submissions`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/modelViewId`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/stages`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/execution-plan`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/stages/stage-a/hyperparameters`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/stages/stage-a/executionParameters`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/stages/stage-a/featureImportances`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/stages/stage-a/trainingData`,
	`/foundry-ml/api/model/dataset/${dataset}/transaction/${transaction}/v1/stages/stage-a/serializationFiles`,
];

test("model dataset sections read the transaction metadata and stage artifacts", async () => {
	const metadata = { inputDatasetRid: "ri.dataset.input", metadata: { trainer: "tree" }, customMetadata: { source: "test" }, metricSets: [{ name: "accuracy", value: 0.8 }], submissions: ["submission-a"], modelViewId: "view-a", stages: [{ uuid: "stage-a", hyperparameters: { depth: 3 }, executionParameters: { cpu: 4 }, featureImportances: [{ name: "a", value: 0.7 }], trainingData: "training-a" }], executionPlan: { steps: [{ stageUuid: "stage-a", worker: "tree" }] } };
	transactions.push({ rid: transaction, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: new Date().toISOString(), closedAt: new Date().toISOString() });
	files.push({ datasetRid: dataset, transactionRid: transaction, path: "model_metadata.json", content: JSON.stringify(metadata), sizeBytes: 5 });
	files.push({ datasetRid: dataset, transactionRid: transaction, path: "stages/stage-a/model.bin", content: "model", sizeBytes: 5 });
	try {
		const expected: Record<string, unknown> = { inputDatasets: [{ datasetRid: "ri.dataset.input" }], metadata: { ...metadata.metadata, inputChannels: [], outputChannels: [] }, customMetadata: metadata.customMetadata, metricSets: metadata.metricSets, submissions: [{ submissionId: "submission-a" }], modelViewId: "view-a", stages: [{ ...metadata.stages[0], name: "stage-a", type: { type: "UNKNOWN", algorithm: null, implementation: {} }, supportedMetadata: { featureImportances: true, hyperparameters: true, executionParameters: true, trainingData: true } }], "execution-plan": metadata.executionPlan };
		for (const [section, value] of Object.entries(expected)) {
			const response = await call(service, "GET", sectionPaths.find(path => path === `${base}/${section}`)!);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(value);
		}
		const stageExpected: Record<string, unknown> = { hyperparameters: { depth: 3 }, executionParameters: { cpu: 4 }, featureImportances: metadata.stages[0].featureImportances, trainingData: [{ dataset: { datasetRid: "training-a" } }], serializationFiles: [{ file: { file: "stages/stage-a/model.bin", transactionRid: transaction } }] };
		for (const [section, value] of Object.entries(stageExpected)) {
			const response = await call(service, "GET", sectionPaths.find(path => path === `${base}/stages/stage-a/${section}`)!);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(value);
		}
		metadata.stages[0].hyperparameters.depth = 9;
		files.find(file => file.datasetRid === dataset && file.path === "model_metadata.json")!.content = JSON.stringify(metadata);
		expect(await (await call(service, "GET", `${base}/stages/stage-a/hyperparameters`)).json()).toEqual({ depth: 9 });
		expect((await call(service, "GET", `${base}/stages/absent/hyperparameters`)).status).toBe(404);
		expect((await call(service, "GET", `${base.replace(transaction, "absent")}/metadata`)).status).toBe(404);
	} finally {
		for (let index = files.length - 1; index >= 0; index--) if (files[index].datasetRid === dataset) files.splice(index, 1);
		transactions.splice(transactions.findIndex(item => item.rid === transaction), 1);
	}
});

test("replacement model assets persist per model dataset", async () => {
	const firstDataset = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const secondDataset = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const replacement = "ri.models.main.model.asset.replacement-a";
	const saved = await call(
		service,
		"POST",
		`/foundry-ml/api/model/dataset/${firstDataset}/replacement`,
		replacement,
	);
	expect(saved.status).toBe(200);
	expect(await saved.json()).toEqual({ modelAssetRid: replacement });
	const loaded = await call(
		service,
		"GET",
		`/foundry-ml/api/model/dataset/${firstDataset}/replacement`,
	);
	expect(await loaded.json()).toEqual({ modelAssetRid: replacement });
	const absent = await call(
		service,
		"GET",
		`/foundry-ml/api/model/dataset/${secondDataset}/replacement`,
	);
	expect(await absent.json()).toEqual({ modelAssetRid: null });
	const invalid = await call(service, "POST", `/foundry-ml/api/model/dataset/${firstDataset}/replacement`, {});
	expect(invalid.status).toBe(400);
	expect(await (await call(service, "GET", `/foundry-ml/api/model/dataset/${firstDataset}/replacement`)).json()).toEqual({ modelAssetRid: replacement });
});

test("model function publishing registers versioned executable sources", async () => {
	const source = "export default function predict(input) { return input.score * 2; }";
	const createdResponse = await call(modelFunctions, "PUT", "/foundry-ml/api/model/function", { displayName: "Scorer", source });
	expect(createdResponse.status).toBe(200);
	const created = await createdResponse.json();
	expect(getFunctionSource(created.functionRid, created.version)?.source).toBe(source);
	const updatedSource = "export default function predict(input) { return input.score * 3; }";
	const updatedResponse = await call(modelUpdateFunctions, "PUT", "/foundry-ml/api/model/update/function", { functionRid: created.functionRid, displayName: "Scorer", source: updatedSource });
	expect(updatedResponse.status).toBe(200);
	const updated = await updatedResponse.json();
	expect(getFunctionSource(updated.functionRid, updated.version)?.source).toBe(updatedSource);
	expect(functionVersionsOf(created.functionRid)).toHaveLength(2);
});
