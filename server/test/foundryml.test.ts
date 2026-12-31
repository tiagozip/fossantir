import { expect, test } from "bun:test";
import { objectives } from "../lib/objectives";
import { branches, files, resources } from "../lib/store";
import type { Ctx } from "../router";
import foundryml from "../services/foundryml";

const call = async (
	path: string,
	method: string,
	body?: unknown,
	contentType: string = "application/json",
) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": contentType },
	});
	const ctx: Ctx = {
		path,
		url,
		method,
		req,
		body: async () => body,
	};
	if (body instanceof Uint8Array) {
		ctx.req.arrayBuffer = async () => body.buffer;
	}
	return await foundryml.handle(ctx);
};

test("foundry-ml environments includes supported frameworks", async () => {
	const res = await call("/foundry-ml/api/import/v1/environments", "GET");
	expect(res.status).toBe(200);
	const data = await res.json();
	expect(data).toContain("sklearn");
});

test("foundry-ml transforms import returns 404 for unknown dataset or branch", async () => {
	const missingDatasetRes = await call(
		"/foundry-ml/api/import/v1/transforms/import",
		"POST",
		{
			inputDatasetRid: "ri.foundry.main.dataset.does-not-exist",
			inputDatasetBranch: "master",
		},
	);
	expect(missingDatasetRes.status).toBe(404);
	const missingDatasetData = await missingDatasetRes.json();
	expect(missingDatasetData.errorName).toBe(
		"FoundryExternalModelImportService:DatasetNotFound",
	);

	const datasetRid = `ri.foundry.main.dataset.transform-import-fake`;
	resources.push({
		rid: datasetRid,
		name: "fake",
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});

	const missingBranchRes = await call(
		"/foundry-ml/api/import/v1/transforms/import",
		"POST",
		{
			inputDatasetRid: datasetRid,
			inputDatasetBranch: "master",
		},
	);
	expect(missingBranchRes.status).toBe(404);
	const missingBranchData = await missingBranchRes.json();
	expect(missingBranchData.errorName).toBe(
		"FoundryExternalModelImportService:BranchNotFound",
	);
});

test("foundry-ml transforms import creates a committed output dataset", async () => {
	const datasetRid = `ri.foundry.main.dataset.transform-import-source`;
	resources.push({
		rid: datasetRid,
		name: "source",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.transform-import-source`,
		datasetRid,
		parentBranchId: null,
		createdAt: new Date().toISOString(),
	});

	const res = await call(
		"/foundry-ml/api/import/v1/transforms/import",
		"POST",
		{
			importFunctionLocator: "sklearn:pickle",
			inputDatasetRid: datasetRid,
			inputDatasetBranch: "master",
			outputDatasetName: "Imported fancy model",
			transformParams: { filename: "model.pkl" },
			transformProfiles: [],
		},
	);
	expect(res.status).toBe(200);
	const data = await res.json();
	expect(typeof data.outputDatasetRid).toBe("string");

	const output = resources.find((r) => r.rid === data.outputDatasetRid);
	expect(output?.name).toBe("Imported fancy model");
	expect(output?.parent).toBe("ri.compass.main.folder.root");

	const outputBranches = branches.filter(
		(b) => b.datasetRid === data.outputDatasetRid,
	);
	expect(outputBranches.some((b) => b.id === "master")).toBe(true);

	const outputFile = files.find(
		(f) =>
			f.datasetRid === data.outputDatasetRid &&
			f.path === "model_metadata.json",
	);
	expect(outputFile).toBeDefined();
	const metadata = JSON.parse(outputFile?.content ?? "{}");
	expect(metadata.importFunctionLocator).toBe("sklearn:pickle");
	expect(metadata.inputDatasetRid).toBe(datasetRid);
});

test("foundry-ml objective search, metadata, and create", async () => {
	const parentRid = "ri.compass.main.folder.root";
	const beforeResources = resources.length;
	const beforeObjectives = objectives.length;
	const res = await call("/foundry-ml/api/objectives/v1/create", "POST", {
		objectiveName: "Churn Prediction",
		parentResource: parentRid,
		objectiveDescription: {
			summary: "predict churn",
			description: "desc",
		},
	});
	expect(res.status).toBe(200);
	const objectiveRid = await res.json();
	expect(typeof objectiveRid).toBe("string");
	expect(resources.length).toBe(beforeResources + 1);
	expect(objectives.length).toBe(beforeObjectives + 1);

	const searchRes = await call(
		"/foundry-ml/api/objectives/search/v1",
		"POST",
		{ filter: { type: "and", and: [] }, text: "churn" },
	);
	expect(searchRes.status).toBe(200);
	expect(await searchRes.json()).toEqual({
		searchLimitHit: false,
		objectiveRids: [objectiveRid],
	});

	const metadataRes = await call(
		"/foundry-ml/api/objectives/v1/objective/metadata",
		"POST",
		{ objectiveRids: [objectiveRid] },
	);
	expect(metadataRes.status).toBe(200);
	expect(await metadataRes.json()).toEqual({
		objectives: [
			{
				objectiveRid,
				status: "ACTIVE",
				summary: "predict churn",
			},
		],
	});
});

test("objective link searches traverse submissions and evaluation datasets", async () => {
	const create = async (objectiveName: string) => (await call(
		"/foundry-ml/api/objectives/v1/create", "POST", { objectiveName, parentResource: "ri.compass.main.folder.root" },
	)).json();
	const objective = await create("linked objective");
	const unrelated = await create("unrelated objective");
	const model = "ri.models.main.model.linked";
	const dataset = "ri.foundry.main.dataset.evaluation";
	const root = "/foundry-ml/api/objectives";
	const submit = async (rid: string, modelRid: string) => (await (await call(
		`${root}/v1/objective/${rid}/submissions`, "POST", { modelRid, modelVersionRid: `${modelRid}.v1` },
	)).json()).rid;
	const submission = await submit(objective, model);
	await submit(unrelated, "ri.models.main.model.other");
	expect((await call(`${root}/v1/objective/${objective}/configuration/v2`, "POST", {
		task: "regression", metric: "rmse", targetColumn: "value", evaluationDatasetRid: dataset,
	})).status).toBe(200);
	const links = async (path: string, request: unknown, method = "POST") => {
		const result = await call(path, method, request);
		expect(result.status).toBe(200);
		return result.json();
	};
	expect(await links("/foundry-ml/api/objectives/search/linked-objectives", { resourceRids: [dataset, model] })).toEqual({ objectiveRids: [objective] });
	expect(await links("/foundry-ml/api/objectives/search/linked-resources", { objectiveRids: [objective] })).toEqual({ resourceRids: [dataset, model] });
	expect(await links("/foundry-ml/api/objectives/search/objectives-linked-to-models", { modelRids: [model] })).toEqual({ modelRidToObjectiveRids: { [model]: [objective] } });
	expect((await links("/foundry-ml/api/objectives/search/linked-models", { modelRids: [model] }, "PUT")).submissions.map((item: { rid: string }) => item.rid)).toEqual([submission]);
});

test("foundry-ml model import and metadata upload", async () => {
	const parentRid = "ri.compass.main.folder.root";
	const fileName = "model.zip";

	const bytes = new Uint8Array([1, 2, 3]);
	const res1 = await call(
		`/foundry-ml/api/import/v1/parent/${parentRid}/file/${fileName}`,
		"POST",
		bytes,
		"application/octet-stream",
	);
	expect(res1.status).toBe(200);
	const data1 = await res1.json();
	expect(data1.datasetRid).toBeDefined();
	expect(data1.transactionRid).toBeDefined();

	const { datasetRid, transactionRid } = data1;

	const metadata = { type: "v1", v1: { modelType: "custom-runtime" } };
	const res2 = await call(
		`/foundry-ml/api/import/v1/dataset/${datasetRid}/transaction/${transactionRid}/file/model_metadata.json`,
		"POST",
		metadata,
	);
	expect(res2.status).toBe(204);

	const savedFile = files.find(
		(f) =>
			f.transactionRid === transactionRid && f.path === "model_metadata.json",
	);
	expect(savedFile).toBeDefined();
	expect(savedFile?.content).toBe(JSON.stringify(metadata));
	expect(await (await call("/foundry-ml/api/import/v1/environments", "GET")).json()).toContain("custom-runtime");
	const existing = await call(`/foundry-ml/api/import/v1/dataset/${datasetRid}/branch/master/file/model.bin`, "POST", new Uint8Array([0, 255]), "application/octet-stream");
	expect(existing.status).toBe(200);
	const uploaded = await existing.json();
	expect(uploaded.datasetRid).toBe(datasetRid);
	expect(files.find((file) => file.transactionRid === uploaded.transactionRid && file.path === "model.bin")?.bytes).toEqual(new Uint8Array([0, 255]));
});
