import { expect, test } from "bun:test";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: payload ? JSON.stringify(payload) : undefined,
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		value: response.status === 204 ? undefined : await response.json(),
	};
};

test("models variant creation via opus-server alias", async () => {
	const { status, value } = await call(
		"/opus-server/api/model/v2/variants",
		"POST",
		{ tags: [], pageSize: 50 }
	);
	expect(status).toBe(200);
	expect(value.modelVariants).toEqual({});
});

test("models variant creation via models alias", async () => {
	const { status, value } = await call(
		"/models/api/model/v2/variants",
		"POST",
		{ tags: [], pageSize: 50 }
	);
	expect(status).toBe(200);
	expect(value.modelVariants).toEqual({});
});

test("models variant read", async () => {
	const { status, value } = await call(
		"/models/api/model-catalog/ri.models.main.model.abc",
		"GET"
	);
	expect(status).toBe(200);
	expect(value.rid).toBe("ri.models.main.model.abc");
});

const base = "/opus-server/api/model";

test("model variants, versions and configs follow the shapes the vertex client reads", async () => {
	const created = (
		await call(`${base}/v2`, "POST", {
			displayName: "Fuel burn",
			tags: ["vertex"],
			modelType: { type: "concrete", concrete: {} },
		})
	).value;
	const variantRid = created.modelVariantRid as string;
	expect(variantRid).toStartWith("ri.models.main.model-variant.");
	expect(created.displayName).toBe("Fuel burn");

	const listed = (
		await call(`${base}/v2/variants`, "POST", {
			tags: [],
			pageSize: 50,
			excludeObjectives: true,
		})
	).value;
	expect(listed.modelVariants[variantRid].modelType.type).toBe("concrete");
	expect(listed.modelVariants[variantRid].tags).toEqual(["vertex"]);
	expect(listed.nextPageToken).toBeNull();

	const version = (
		await call(`${base}/v3/${variantRid}`, "POST", {
			locator: { locator: { fooFunctionRid: "ri.function-registry.main.function.f", fooFunctionVersion: "1.0.0" } },
			data: {
				type: "concrete",
				concrete: {
					inputs: {
						features: { type: "tabular", tabular: { columns: [{ name: "speed", required: true }] } },
					},
					outputs: {
						prediction: { type: "tabular", tabular: { columns: [{ name: "fuel", required: true }] } },
					},
				},
			},
		})
	).value;
	const versionRid = version.modelVersionRid as string;
	const versionList = (
		await call(`${base}/v2/${variantRid}/versions`, "GET")
	).value;
	expect(versionList.modelVersions[versionRid].version).toBe(1);
	const loaded = (
		await call(`${base}/v3/${variantRid}/version/${versionRid}`, "GET")
	).value;
	expect(loaded.locator.locator.fooFunctionVersion).toBe("1.0.0");
	expect(loaded.data.concrete.inputs.features.tabular.columns[0].name).toBe("speed");
	expect(loaded.data.concrete.outputs.prediction.tabular.columns[0].name).toBe("fuel");
	expect((await call(`${base}/v3/versions`, "POST", { modelVersionRids: [versionRid] })).value.modelVersions[versionRid].modelVariantRid).toBe(variantRid);

	expect((await call(`${base}/v2/config/variant/${variantRid}/published/latest`, "GET")).value).toBeNull();
	const draftRid = (await call(`${base}/v2/config/${versionRid}`, "PUT")).value as string;
	expect(typeof draftRid).toBe("string");
	const drafts = (await call(`${base}/v2/config/${versionRid}/draft`, "GET")).value;
	expect(Object.keys(drafts)).toEqual([draftRid]);
	expect(typeof drafts[draftRid]).toBe("string");

	const updated = await call(`${base}/v3/config/${draftRid}`, "POST", {
		type: "concrete",
		concrete: {
			inputMappingUpdates: { speed: { type: "map", map: { type: "property", property: "speed" } } },
			outputMappingUpdates: { fuel: { type: "map", map: { type: "property", property: "fuel" } }, extra: { type: "unmap", unmap: {} } },
			optionalOutputParameters: { extra: true },
			mappingUpdates: {},
		},
	});
	expect(updated.status).toBe(200);
	const config = (await call(`${base}/v3/config/${draftRid}`, "GET")).value;
	expect(config.configData.type).toBe("concrete");
	expect(config.configData.concrete.inputs.speed.property).toBe("speed");
	expect(config.configData.concrete.outputs.extra).toBeNull();
	expect(config.configData.concrete.unmappedOutputParameters).toEqual(["extra"]);
	expect(config.configData.concrete.optionalOutputParameters).toEqual(["extra"]);
	expect(config.publishStatus.type).toBe("draft");

	expect((await call(`${base}/v2/config/${draftRid}/publish`, "POST", { message: "first" })).value).toBe(true);
	expect((await call(`${base}/v2/config/${versionRid}/draft`, "GET")).value).toEqual({});
	const published = (
		await call(`${base}/v3/${variantRid}/version/${versionRid}/config/published`, "GET")
	).value;
	expect(published[draftRid].version).toBe(1);
	expect(published[draftRid].message).toBe("first");
	expect((await call(`${base}/v2/config/variant/${variantRid}/published/latest`, "GET")).value).toBe(draftRid);
	const final = (await call(`${base}/v3/config/${draftRid}`, "GET")).value;
	expect(final.publishStatus.type).toBe("published");
	expect(final.publishStatus.published.version).toBe(1);

	const branched = (await call(`${base}/v2/config/${versionRid}?branchedFrom=${draftRid}`, "PUT")).value as string;
	const copy = (await call(`${base}/v3/config/${branched}`, "GET")).value;
	expect(copy.configData.concrete.inputs.speed.property).toBe("speed");
	expect(copy.publishStatus.type).toBe("draft");

	await call(`${base}/v2/${variantRid}/tag`, "PUT", { tag: "hidden" });
	const tagged = (await call(`${base}/v2/variants`, "POST", { tags: ["hidden"] })).value;
	expect(Object.keys(tagged.modelVariants)).toEqual([variantRid]);
});

test("model studio local training persists trained models and predicts through the model api", async () => {
	const datasetRid = `ri.foundry.main.dataset.model-studio-${crypto.randomUUID()}`;
	resources.push({
		rid: datasetRid,
		name: "training-dataset",
		type: "dataset",
		parent: "ri.compass.main.folder.root",
		createdBy: "test",
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
		schema: {
			fields: [
				{ name: "feature", type: "DOUBLE" },
				{ name: "target", type: "DOUBLE" },
			],
		},
	});
	const store = await import("../lib/store");
	const transactionRid = `ri.foundry.main.transaction.${crypto.randomUUID()}`;
	store.transactions.push({
		rid: transactionRid,
		datasetRid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: new Date().toISOString(),
		closedAt: new Date().toISOString(),
	});
	store.files.push({
		datasetRid,
		transactionRid,
		path: "data.csv",
		sizeBytes: 62,
		content:
			"feature,target\n1,2\n2,4\n3,6\n4,8\n5,10\n6,12\n7,14\n8,16\n9,18\n10,20\n",
	});

	const studio = (await call("/models/api/studio", "POST", { name: "Regression studio" })).value.modelStudio;
	const config = (await call(`/models/api/studio/${studio.rid}/config`, "POST", { name: "Regression config" })).value.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: {
				trainingData: {
					dataset: {
						rid: datasetRid,
						columnMapping: {
							target_column: ["target"],
							feature_columns: ["feature"],
						},
					},
				},
			},
			outputs: {
				model: {
					model: {
						modelRid: "ri.models.main.model.demo-trained",
					},
				},
			},
			customConfig: {
				presets: "medium_quality",
				metric: "mean_squared_error",
				time_limit: 7200,
			},
		},
	});
	const launched = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {})).value;
	const runRid = launched.rid as string;
	expect(launched.status).toBe("RUNNING");

	const modelsModule = await import("../services/models");
	await modelsModule.settleTraining();

	const run = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).value.runs[0];
	expect(run.rid).toBe(runRid);
	expect(run.status).toBe("SUCCEEDED");
	expect(run.modelRid).toBe("ri.models.main.model.demo-trained");
	expect(run.modelVersionRid).toStartWith("ri.models.main.model-version.");
	expect(run.metrics.r2).toBeGreaterThan(0.99);

	const model = (await call(`/models/api/models/${encodeURIComponent(run.modelRid)}`, "GET")).value;
	expect(model.versions).toContain(run.modelVersionRid);
	const version = (await call(`/models/api/models/${encodeURIComponent(run.modelRid)}/versions`, "GET")).value.values[0];
	expect(version.metrics.r2).toBeGreaterThan(0.99);

	const prediction = (await call(`/models/api/models/${encodeURIComponent(run.modelRid)}/predict`, "POST", {
		rows: [{ feature: 11 }],
		modelVersionRid: run.modelVersionRid,
	})).value;
	expect(prediction.modelVersionRid).toBe(run.modelVersionRid);
	expect(prediction.predictions).toHaveLength(1);
	expect(Number(prediction.predictions[0])).toBeGreaterThan(21.5);
	expect(Number(prediction.predictions[0])).toBeLessThan(22.5);
});

test("model studio unsupported runners and trainer types fail with a reason", async () => {
	const trainingRunnerModule = await import("../lib/training-runner");
	const original = await trainingRunnerModule.trainingRunner();
	await trainingRunnerModule.setTrainingRunner("modal");

	const studio = (await call("/models/api/studio", "POST", { name: "Failure studio" })).value.modelStudio;
	const config = (await call(`/models/api/studio/${studio.rid}/config`, "POST", { name: "Failure config" })).value.config;
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.tabular-regression",
		workerConfig: {
			inputs: {},
			outputs: {},
		},
	});
	const modalLaunch = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {})).value;
	const modelsModule = await import("../services/models");
	await modelsModule.settleTraining();
	const modalRun = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).value.runs.find((item: { rid: string }) => item.rid === modalLaunch.rid);
	expect(modalRun.status).toBe("FAILED");
	expect(modalRun.error).toContain("modal training runner is not configured");

	await trainingRunnerModule.setTrainingRunner("local");
	await call(`/models/api/studio/${studio.rid}/config/${config.rid}`, "POST", {
		trainerId: "ri.models..trainer.unsloth-lm-finetuning",
		workerConfig: {
			inputs: {},
			outputs: {},
		},
	});
	const unsupported = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/launch/v2`, "POST", {})).value;
	await modelsModule.settleTraining();
	const unsupportedRun = (await call(`/models/api/studio/${studio.rid}/config/${config.rid}/runs`, "GET")).value.runs.find((item: { rid: string }) => item.rid === unsupported.rid);
	expect(unsupportedRun.status).toBe("FAILED");
	expect(unsupportedRun.error).toContain("the local runner trains tabular regression, tabular classification and time series trainers");

	await trainingRunnerModule.setTrainingRunner(original);
});
