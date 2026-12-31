import { afterAll, expect, test } from "bun:test";
import { pg } from "../db";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { setTrainingRunner } from "../lib/training-runner";
import { branches, files, now, resources, schemas, transactions } from "../lib/store";
import gateway, { resolveQuery } from "./graphql-gateway";
import models, { experimentOfVersion, settleTraining } from "./models";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/models/api${path}`);
	const response = await models.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	return response as Response;
};

const created: string[] = [];

const seedDataset = (name: string, header: string[], rows: unknown[][]) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const ts = now();
	const txn = `ri.foundry-catalog.main.transaction.${name}`;
	const csv = `${[header, ...rows].map((row) => row.join(",")).join("\n")}\n`;
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: null,
		createdBy: "test",
		createdAt: ts,
		updatedAt: ts,
	});
	branches.push({
		id: "master",
		rid: `ri.foundry-catalog.main.branch.${name}`,
		datasetRid: rid,
		parentBranchId: null,
		createdAt: ts,
	});
	transactions.push({
		rid: txn,
		datasetRid: rid,
		branchId: "master",
		status: "COMMITTED",
		type: "SNAPSHOT",
		startedAt: ts,
		closedAt: ts,
	});
	files.push({
		path: "data.csv",
		datasetRid: rid,
		transactionRid: txn,
		sizeBytes: csv.length,
		content: csv,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: header.map((column) => ({
			name: column,
			type: column === "label" ? "STRING" : "DOUBLE",
			nullable: false,
		})),
	});
	return rid;
};

const gql = async (name: string, variables: Record<string, unknown>) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, variables }] }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

const newStudio = async (trainerId: string, workerConfig: unknown) => {
	const studioRid = (
		await (await call("/studio", "POST", { name: "Runner studio" })).json()
	).modelStudio.rid;
	created.push(studioRid);
	const configRid = (
		await (
			await call(`/studio/${studioRid}/config`, "POST", { name: "model-config" })
		).json()
	).config.modelStudioConfigRid;
	await call(`/studio/${studioRid}/config/${configRid}`, "POST", {
		trainerId,
		workerConfig,
		resources: { cpu: "1", memory: "4G" },
		changelog: "run",
	});
	return { studioRid, configRid };
};

const launch = async (studioRid: string, configRid: string) => {
	const response = await call(
		`/studio/${studioRid}/config/${configRid}/launch/v2`,
		"POST",
		{},
	);
	const run = await response.json();
	await settleTraining();
	const runs = await (await call(`/studio/${studioRid}/runs`)).json();
	return {
		launched: run,
		run: runs.runs.find((item: { rid: string }) => item.rid === run.rid),
	};
};

const trainingRows = Array.from({ length: 40 }, (_, i) => {
	const a = (i * 7) % 11;
	const b = (i * 3) % 5;
	return [a, b, 2 * a + 3 * b + 1, a + b > 7 ? "high" : "low"];
});

afterAll(async () => {
	for (let i = buildRuns.length - 1; i >= 0; i--)
		if (created.includes(buildRuns[i].datasetRid)) buildRuns.splice(i, 1);
	await saveBuildRuns();
	await pg`delete from kv where namespace = 'models' and key = 'studio'`;
	await pg`delete from resources where rid = any(${created}::text[])`;
});

test("model studio configs, versions, and launches persist through the studio api", async () => {
	const createdStudio = await (
		await call("/studio", "POST", {
			name: "Forecasting studio",
			parentRid: null,
		})
	).json();
	const studioRid = createdStudio.modelStudio.rid;
	created.push(studioRid);
	expect(studioRid).toStartWith("ri.models.main.model-studio.");

	const fetchedStudio = await (await call(`/studio/${studioRid}`)).json();
	expect(fetchedStudio.name).toBe("Forecasting studio");

	const createdConfig = await (
		await call(`/studio/${studioRid}/config`, "POST", { name: "model-config" })
	).json();
	const configRid = createdConfig.config.modelStudioConfigRid;
	expect(configRid).toStartWith("ri.models.main.model-studio-config.");

	const version = await (
		await call(`/studio/${studioRid}/config/${configRid}`, "POST", {
			trainerId: "ri.models..trainer.unsloth-lm-finetuning",
			workerConfig: { inputs: {}, outputs: {}, customConfig: { epochs: 1 } },
			resources: { cpu: "1", memory: "8G", gpu: "A100", gpuCount: 1 },
			changelog: "initial",
		})
	).json();
	expect(version.version).toBe(1);
	expect(version.trainer.trainerId).toBe(
		"ri.models..trainer.unsloth-lm-finetuning",
	);
	expect(version.workerConfig.customConfig.epochs).toBe(1);
	expect(version.resources.resourceQueue ?? null).toBe(null);

	const configs = await (await call(`/studio/${studioRid}/configs`)).json();
	expect(configs.configs).toHaveLength(1);
	expect(configs.configs[0].versions[0].changelog).toBe("initial");

	const latest = await (
		await call(`/studio/${studioRid}/config/${configRid}/version`)
	).json();
	expect(latest.rid).toBe(version.rid);

	const launch = await (
		await call(`/studio/${studioRid}/config/${configRid}/launch/v2`, "POST", {})
	).json();
	expect(launch.buildRid).toStartWith("ri.build2.main.build.");
	expect(launch.jobRid).toStartWith("ri.build2.main.job.");
	expect(launch.configRid).toBe(configRid);
	expect(launch.configVersion).toBe(1);
	expect(launch.configVersionRunSequence).toBe(1);

	const runs = await (await call(`/studio/${studioRid}/runs`)).json();
	expect(runs.runs).toHaveLength(1);
	expect(runs.runs[0].modelStudioConfigVersionRid).toBe(version.rid);

	const defaultsVersion = await (
		await call(`/studio/${studioRid}/config/${configRid}`, "POST", {
			trainerId: "ri.models..trainer.tabular-regression",
		})
	).json();
	expect(defaultsVersion.workerConfig.customConfig).toEqual({
		presets: "medium_quality",
		metric: "mean_squared_error",
		time_limit: 7200,
	});
	expect(defaultsVersion.resources).toEqual({
		cpu: "1",
		memory: "8G",
		gpu: null,
		resourceQueue: null,
	});

	const stored = await pg`select value from kv where namespace = 'models' and key = 'studio'`;
	expect(stored).toHaveLength(1);
	expect(stored[0].value.studios[0].rid).toBe(studioRid);
});

test("model studio exposes default and registered trainers", async () => {
	const trainers = await (await call("/studio/trainers")).json();
	expect(trainers.map((item: { trainerId: string }) => item.trainerId)).toContain(
		"ri.models..trainer.dpo-lm-finetuning",
	);
	const regression = trainers.find(
		(item: { trainerId: string }) =>
			item.trainerId === "ri.models..trainer.tabular-regression",
	);
	const schema = JSON.parse(regression.customConfigSchema);
	expect(schema.$schema).toBe("http://json-schema.org/draft-07/schema#");
	expect(schema.type).toBe("object");
	expect(schema.properties.presets.default).toBe(
		"medium_quality",
	);
	expect(schema.properties.metric.default).toBe(
		"mean_squared_error",
	);
	expect(schema.properties.time_limit.default).toBe(7200);
	expect(schema.testMetrics).toEqual([
		"r2",
		"MAE",
		"MSE",
		"RMSE",
		"pearsonr",
	]);
	const defaults = await (await call("/studio/default-trainers")).json();
	expect(defaults.LLM_FINETUNING).toBe(
		"ri.models..trainer.unsloth-lm-finetuning",
	);

	const registered = await (
		await call("/studio/registered-trainers", "POST", { name: "Custom" })
	).json();
	expect(registered.trainerRid).toStartWith("ri.models.main.registered-trainer.");
	const validation = await (
		await call(
			`/studio/registered-trainers/${registered.trainerRid}/validate`,
			"PUT",
			{},
		)
	).json();
	expect(validation.valid).toBe(true);
});

test("training run reads the dataset, trains a model and exposes the version", async () => {
	const dataset = seedDataset(
		"studio_regression",
		["a", "b", "target", "label"],
		trainingRows,
	);
	const workerConfig = {
		name: "regress",
		inputs: {
			training: {
				type: "dataset",
				dataset: {
					rid: dataset,
					columnMapping: { target_column: ["target"] },
					ignoreColumns: ["label"],
					selectColumns: [],
				},
			},
		},
		outputs: {
			model: {
				type: "model",
				model: { modelRid: "ri.models.main.model.studio-regression" },
			},
		},
		customConfig: {},
	};
	const { studioRid, configRid } = await newStudio(
		"ri.models..trainer.tabular-regression",
		workerConfig,
	);
	const { launched, run } = await launch(studioRid, configRid);
	expect(launched.status).toBe("RUNNING");
	expect(run.status).toBe("SUCCEEDED");
	expect(run.error).toBeUndefined();
	expect(run.metrics.r2).toBeGreaterThan(0.99);
	expect(run.modelRid).toBe("ri.models.main.model.studio-regression");
	const build = buildRuns.find((item) => item.buildRid === launched.buildRid);
	expect(build?.status).toBe("SUCCEEDED");
	expect(build?.datasetRid).toBe(studioRid);

	const version = await (await call(`/model/v2/${run.modelVersionRid}`)).json();
	expect(version.version).toBe(1);
	expect(version.features).toEqual(["a", "b"]);
	const model = await (
		await call("/models/ri.models.main.model.studio-regression")
	).json();
	expect(model.versions).toEqual([run.modelVersionRid]);

	const prediction = await (
		await call(
			"/models/ri.models.main.model.studio-regression/predict",
			"POST",
			{ rows: [{ a: 4, b: 2 }] },
		)
	).json();
	expect(prediction.predictions[0]).toBeCloseTo(15, 3);

	const second = await launch(studioRid, configRid);
	expect(second.run.configVersionRunSequence).toBe(2);
	const versions = await (
		await call("/models/ri.models.main.model.studio-regression/versions")
	).json();
	expect(versions.values.map((item: { version: number }) => item.version)).toEqual([
		1, 2,
	]);

	const listed = await gql("ListModelStudioRuns", {
		modelStudioRid: studioRid,
		globalBranchRid: null,
		pageSize: 10,
	});
	const listedRuns =
		listed.modelStudio.configsV2.configs[0].branch.runs.runs;
	expect(listedRuns).toHaveLength(2);
	expect(listedRuns[0].configVersionRunSequence).toBe(2);
	expect(listedRuns[0].job.rid).toBe(second.run.jobRid);
	expect(listedRuns[1].resolvedOutputs[0].output.rid).toBe(run.modelVersionRid);
	expect(listedRuns[1].resolvedOutputs[0].output.model.rid).toBe(
		"ri.models.main.model.studio-regression",
	);
	expect(listedRuns[1].modelStudioConfigVersion.version).toBe(1);

	const status = await gql("JobStatusQuery", { jobRid: run.jobRid });
	expect(status.jobV2.response.status).toBe("SUCCEEDED");

	const page = await gql("ModelBranchSelectionData", {
		modelRid: "ri.models.main.model.studio-regression",
		modelVersionRid: run.modelVersionRid,
	});
	expect(page.model.defaultBranch.versions.values.map((item: { rid: string }) => item.rid)).toEqual([
		second.run.modelVersionRid,
		run.modelVersionRid,
	]);
	const sidebar = resolveQuery(
		"query V($modelRid: RID!, $v: RID!) { model(modelRid: $modelRid) { version(versionRid: $v) { rid version created { time } experiment { rid status { __typename } } } } }",
		{ modelRid: "ri.models.main.model.studio-regression", v: run.modelVersionRid },
	) as { model: { version: Record<string, unknown> & { experiment: { rid: string } } } };
	const shown = sidebar.model.version;
	expect(shown.version).toBe(1);
	expect(shown.experiment.rid).toBe(
		String(experimentOfVersion(run.modelVersionRid)?.experiment?.rid),
	);
	expect(shown.experiment.rid).toBeTruthy();
});

test("classification trains and a failing input reports the reason", async () => {
	const dataset = seedDataset(
		"studio_classification",
		["a", "b", "target", "label"],
		trainingRows,
	);
	const input = (target: string) => ({
		name: "classify",
		inputs: {
			training: {
				type: "dataset",
				dataset: {
					rid: dataset,
					columnMapping: { target_column: [target] },
					ignoreColumns: ["target"],
					selectColumns: [],
				},
			},
		},
		outputs: {
			model: { type: "model", model: { modelRid: "ri.models.main.model.studio-class" } },
		},
		customConfig: {},
	});
	const good = await newStudio(
		"ri.models..trainer.tabular-classification",
		input("label"),
	);
	const trained = await launch(good.studioRid, good.configRid);
	expect(trained.run.status).toBe("SUCCEEDED");
	expect(trained.run.metrics.accuracy).toBeGreaterThan(0.8);
	const prediction = await (
		await call("/models/ri.models.main.model.studio-class/predict", "POST", {
			rows: [{ a: 10, b: 4 }, { a: 0, b: 0 }],
		})
	).json();
	expect(prediction.predictions).toEqual(["high", "low"]);

	const bad = await newStudio(
		"ri.models..trainer.tabular-classification",
		input("missing"),
	);
	const failed = await launch(bad.studioRid, bad.configRid);
	expect(failed.run.status).toBe("FAILED");
	expect(failed.run.error).toContain('column "missing"');
	expect(failed.run.resolvedOutputs).toEqual([]);
	const failedStatus = await gql("JobStatusQuery", { jobRid: failed.run.jobRid });
	expect(failedStatus.jobV2.response.status).toBe("FAILED");
});

test("unsupported trainers and unconfigured runners fail with a reason", async () => {
	const llm = await newStudio("ri.models..trainer.unsloth-lm-finetuning", {
		name: "llm",
		inputs: {},
		outputs: {},
		customConfig: {},
	});
	const unsupported = await launch(llm.studioRid, llm.configRid);
	expect(unsupported.run.status).toBe("FAILED");
	expect(unsupported.run.error).toContain("tabular regression");

	const dataset = seedDataset("studio_runner", ["a", "target"], [
		[1, 2],
		[2, 4],
		[3, 6],
	]);
	const tabular = await newStudio("ri.models..trainer.tabular-regression", {
		name: "remote",
		inputs: {
			training: {
				type: "dataset",
				dataset: {
					rid: dataset,
					columnMapping: { target_column: ["target"] },
					ignoreColumns: [],
					selectColumns: [],
				},
			},
		},
		outputs: {},
		customConfig: {},
	});
	await setTrainingRunner("modal");
	try {
		const remote = await launch(tabular.studioRid, tabular.configRid);
		expect(remote.run.status).toBe("FAILED");
		expect(remote.run.error).toContain("modal training runner is not configured");
	} finally {
		await setTrainingRunner("local");
	}
	const local = await launch(tabular.studioRid, tabular.configRid);
	expect(local.run.status).toBe("SUCCEEDED");
	expect(local.run.modelRid).toStartWith("ri.models.main.model.");
});

test("a canceled build stays canceled when the training finishes", async () => {
	const dataset = seedDataset("studio_cancel", ["a", "target"], [
		[1, 2],
		[2, 4],
		[3, 6],
	]);
	const { studioRid, configRid } = await newStudio(
		"ri.models..trainer.tabular-regression",
		{
			name: "cancel",
			inputs: {
				training: {
					type: "dataset",
					dataset: {
						rid: dataset,
						columnMapping: { target_column: ["target"] },
						ignoreColumns: [],
						selectColumns: [],
					},
				},
			},
			outputs: {},
			customConfig: {},
		},
	);
	const response = await call(
		`/studio/${studioRid}/config/${configRid}/launch/v2`,
		"POST",
		{},
	);
	const run = await response.json();
	const build = buildRuns.find((item) => item.buildRid === run.buildRid);
	if (build) build.status = "CANCELED";
	await settleTraining();
	const runs = await (await call(`/studio/${studioRid}/runs`)).json();
	expect(runs.runs[0].status).toBe("CANCELED");
	expect(runs.runs[0].resolvedOutputs).toEqual([]);
});
