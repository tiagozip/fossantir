import { kvGet, kvSet, kvWriter } from "../db";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import {
	cancelExperiment,
	labelExperiment,
	peekExperiment,
	outputModelRidOf,
	runTraining,
	type TrainingResult,
} from "../lib/model-studio-runner";
import { bindModel } from "../lib/ml/adapters";
import { mlExecutor } from "../lib/ml/executor";
import {
	autogluonTrainers,
	mlTrainerById,
	mlTrainers,
	type PythonTrainerSpec,
} from "../lib/ml/trainers";
import { trainFromWorkerConfig } from "../lib/ml/studio";
import type { AdapterRef, PredictOptions } from "../lib/ml/types";
import type { TrainedModel } from "../lib/model-training";
import { me, resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";
import { recordExperiment } from "./models-experiments";

const PREFIX = "/models/api";
const MODEL_RID = /^ri\.models\.main\.model\./;
const MODEL_STUDIO_RID = /^ri\.models\.main\.model-studio\./;
const MODEL_STUDIO_CONFIG_RID = /^ri\.models\.main\.model-studio-config\./;

type Variant = {
	rid: string;
	name: string;
	description: string;
	tags: string[];
	createdAt: string;
	createdBy: string;
	modelVersionRids: string[];
	modelVariantRid: string;
	displayName: string;
	modelType: Record<string, unknown>;
	[key: string]: unknown;
};
type Version = {
	rid: string;
	modelVariantRid: string;
	modelVersionRid: string;
	version: number;
	hidden: boolean;
	createdAt: string;
	createdBy: string;
	locator: Record<string, unknown>;
	data?: {
		type: "concrete";
		concrete: {
			inputs: Record<string, unknown>;
			outputs: Record<string, unknown>;
		};
	};
	[key: string]: unknown;
};
type ConfigData =
	| {
			type: "concrete";
			concrete: {
				inputs: Record<string, unknown>;
				outputs: Record<string, unknown>;
				unmappedOutputParameters: string[];
				optionalOutputParameters: string[];
			};
	  }
	| { type: "mapper"; mapper: Record<string, unknown> }
	| { type: "meta"; meta: Record<string, unknown> };
type Config = {
	rid: string;
	configRid: string;
	modelVariantRid: string;
	modelVersionRid: string;
	published: boolean;
	branchedFrom: string | null;
	createdAt: string;
	createdBy: string;
	lastUpdatedAt: string;
	publishedAt?: string;
	configData: ConfigData;
	publishStatus: Record<string, unknown>;
	[key: string]: unknown;
};

type CatalogData = {
	variants: Variant[];
	versions: Version[];
	configs: Config[];
};

type ModelStudio = {
	rid: string;
	modelStudioRid: string;
	name: string;
	parentRid: string | null;
	createdAt: string;
	createdBy: string;
	[key: string]: unknown;
};

type ModelStudioConfig = {
	rid: string;
	modelStudioConfigRid: string;
	modelStudioRid: string;
	name: string;
	createdAt: string;
	createdBy: string;
	versions: ModelStudioConfigVersion[];
	[key: string]: unknown;
};

type ModelStudioConfigVersion = {
	rid: string;
	modelStudioConfigRid: string;
	modelStudioRid: string;
	version: number;
	branch: string | null;
	trainer: Record<string, unknown>;
	workerConfig: Record<string, unknown>;
	resources: Record<string, unknown>;
	changelog: string;
	created: { time: string; userId: string };
	[key: string]: unknown;
};

type ModelStudioRun = {
	rid: string;
	buildRid: string;
	modelStudioRid: string;
	modelStudioConfigRid: string;
	modelStudioConfigVersionRid: string;
	branch: string | null;
	createdAt: string;
	[key: string]: unknown;
};

type TrainedModelVersion = {
	rid: string;
	modelVersionRid: string;
	modelRid: string;
	version: number;
	runRid: string;
	trainerType: string;
	runner: string;
	metrics: Record<string, number>;
	trainedRows: number;
	artifact?: TrainedModel;
	adapter?: AdapterRef;
	createdAt: string;
	createdBy: string;
};

type ModelStudioData = {
	studios: ModelStudio[];
	configs: ModelStudioConfig[];
	runs: ModelStudioRun[];
	trainedVersions?: TrainedModelVersion[];
	registeredTrainers: Record<string, unknown>[];
};

const variants = new Map<string, Variant>();
const versions = new Map<string, Version>();
const configs = new Map<string, Config>();
const studios = new Map<string, ModelStudio>();
const studioConfigs = new Map<string, ModelStudioConfig>();
const studioRuns = new Map<string, ModelStudioRun>();
const trainedVersions = new Map<string, TrainedModelVersion>();
const registeredTrainers = new Map<string, Record<string, unknown>>();

const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();

const branchKey = (value: unknown) =>
	typeof value === "string" && value.length > 0 ? value : null;

const branchFromIdentifier = (value: unknown): string | null => {
	if (typeof value === "string") return branchKey(value);
	if (!value || typeof value !== "object") return null;
	const branch = value as { globalBranchRid?: unknown; global?: { nonDefault?: unknown }; nonDefault?: unknown };
	return branchKey(branch.globalBranchRid ?? branch.global?.nonDefault ?? branch.nonDefault);
};

const encodePageToken = (offset: number) => (offset > 0 ? String(offset) : null);

const paginate = <T>(items: T[], token: string | null, size: number) => {
	const offset = Math.max(0, Number(token) || 0);
	const pageSize = Math.min(1000, Math.max(1, Number(size) || 100));
	const next = offset + pageSize < items.length ? String(offset + pageSize) : null;
	return { values: items.slice(offset, offset + pageSize), nextPageToken: next };
};

const saveStudioData = kvWriter("models", "studio", () => ({
	studios: [...studios.values()],
	configs: [...studioConfigs.values()],
	runs: [...studioRuns.values()],
	trainedVersions: [...trainedVersions.values()],
	registeredTrainers: [...registeredTrainers.values()],
}));

const saveCatalog = kvWriter("models", "catalog", () => ({
	variants: [...variants.values()],
	versions: [...versions.values()],
	configs: [...configs.values()],
}));

const loadCatalog = async () => {
	const stored = await kvGet<CatalogData>("models", "catalog");
	if (!stored) return;
	for (const item of stored.variants ?? []) variants.set(item.rid, item);
	for (const item of stored.versions ?? []) versions.set(item.rid, item);
	for (const item of stored.configs ?? []) configs.set(item.rid, item);
};

const loadStudioData = async () => {
	await loadCatalog();
	const stored = await kvGet<ModelStudioData>("models", "studio");
	if (!stored) return;
	for (const item of stored.studios ?? []) studios.set(item.rid, item);
	for (const item of stored.configs ?? []) studioConfigs.set(item.rid, item);
	for (const item of stored.runs ?? []) studioRuns.set(item.rid, item);
	for (const item of stored.trainedVersions ?? [])
		trainedVersions.set(item.rid, item);
	for (const item of stored.registeredTrainers ?? []) {
		const rid = String(item.rid ?? item.trainerRid ?? "");
		if (rid) registeredTrainers.set(rid, item);
	}
};

const interruptedRuns = async () => {
	const stale = [...studioRuns.values()].filter(
		(run) => run.status === "RUNNING",
	);
	if (!stale.length) return;
	for (const run of stale) {
		const finished = stamp();
		run.status = "FAILED";
		run.finishedAt = finished;
		run.error = "the server restarted while the training run was in progress";
		const build = buildRuns.find((item) => item.buildRid === run.buildRid);
		if (!build || build.status !== "RUNNING") continue;
		build.status = "FAILED";
		build.finishedAt = finished;
		build.error = run.error;
	}
	await Promise.all([saveStudioData(), saveBuildRuns()]);
};

const loadedStudioData = loadStudioData().then(interruptedRuns);

const notFound = (rid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: uid(),
			parameters: { rid },
		},
		{ status: 404 },
	);

const page = (key: string, items: Record<string, unknown>) => ({
	[key]: items,
	nextPageToken: null,
});

const toMap = <T extends { rid: string }>(items: T[]) =>
	Object.fromEntries(items.map((x) => [x.rid, x]));

const versionsOf = (variantRid: string) =>
	[...versions.values()].filter((v) => v.modelVariantRid === variantRid);

const configsOf = (versionRid: string) =>
	[...configs.values()].filter((c) => c.modelVersionRid === versionRid);

const emptyConcrete = (): ConfigData => ({
	type: "concrete",
	concrete: {
		inputs: {},
		outputs: {},
		unmappedOutputParameters: [],
		optionalOutputParameters: [],
	},
});

const versionDataOf = (value: Record<string, any> | undefined) => ({
	type: "concrete" as const,
	concrete: {
		inputs:
			value?.data?.type === "concrete" && value?.data?.concrete?.inputs
				? structuredClone(value.data.concrete.inputs)
				: {},
		outputs:
			value?.data?.type === "concrete" && value?.data?.concrete?.outputs
				? structuredClone(value.data.concrete.outputs)
				: {},
	},
});

const publishedOf = (version: string) =>
	configsOf(version).filter((x) => x.published);

const publishedMap = (items: Config[]) =>
	Object.fromEntries(
		items.map((x) => [
			x.configRid,
			{
				version: (x.publishStatus.published as { version: number }).version,
				lastUpdatedAt: x.lastUpdatedAt,
				message: (x.publishStatus.published as { message?: string }).message,
				publishedBy: x.createdBy,
			},
		]),
	);

type MappingUpdate = { type: string; map?: unknown };

const applyMappingUpdates = (
	target: Record<string, unknown>,
	updates: Record<string, MappingUpdate> | undefined,
) => {
	const unmapped: string[] = [];
	const removed: string[] = [];
	for (const [key, update] of Object.entries(updates ?? {})) {
		if (update.type === "map") target[key] = update.map;
		else if (update.type === "unmap") {
			target[key] = null;
			unmapped.push(key);
		} else if (update.type === "remove") {
			delete target[key];
			removed.push(key);
		}
	}
	return { unmapped, removed };
};

const applyConfigDiff = (config: Config, diff: Record<string, any>) => {
	if (diff.type === "meta") {
		const current =
			config.configData.type === "meta" ? config.configData.meta : {};
		config.configData = { type: "meta", meta: { ...current, ...diff.meta } };
	} else if (diff.type === "concrete") {
		if (config.configData.type !== "concrete")
			config.configData = emptyConcrete();
		const data = (config.configData as Extract<ConfigData, { type: "concrete" }>)
			.concrete;
		const update = diff.concrete ?? {};
		applyMappingUpdates(data.inputs, update.inputMappingUpdates);
		const outputs = applyMappingUpdates(
			data.outputs,
			update.outputMappingUpdates,
		);
		const optional = new Set(data.optionalOutputParameters);
		for (const [key, flag] of Object.entries(
			(update.optionalOutputParameters ?? {}) as Record<string, boolean>,
		))
			flag ? optional.add(key) : optional.delete(key);
		data.optionalOutputParameters = [...optional];
		const unmapped = new Set(data.unmappedOutputParameters);
		for (const key of outputs.unmapped) unmapped.add(key);
		for (const key of Object.keys(update.outputMappingUpdates ?? {}))
			if (!outputs.unmapped.includes(key)) unmapped.delete(key);
		data.unmappedOutputParameters = [...unmapped];
	}
	config.lastUpdatedAt = stamp();
};

const modelView = (v: Variant) => ({
	...v,
	modelRid: v.rid,
	versions: [
		...versionsOf(v.rid).map((x) => x.rid),
		...trainedVersionsOf(v.rid).map((x) => x.rid),
	],
});

const trainer = (
	id: string,
	name: string,
	type = "LLM_FINETUNING",
	version = "1.0.0",
	customConfigSchema: Record<string, unknown> = {
		type: "object",
		properties: {},
		additionalProperties: true,
	},
) => ({
	id,
	trainerId: id,
	version,
	name,
	displayName: name,
	description: `${name} trainer`,
	type,
	inputs: {},
	outputs: {
		model: {
			name: "Model",
			description: "Trained model",
			type: { type: "model", model: {} },
		},
	},
	customConfigSchema,
});

const tabularCustomConfigSchema = {
	type: "object",
	properties: {
		presets: {
			type: "string",
			enum: ["medium_quality"],
			default: "medium_quality",
		},
		metric: {
			type: "string",
			enum: ["mean_squared_error"],
			default: "mean_squared_error",
		},
		time_limit: {
			type: "integer",
			default: 7200,
			minimum: 1,
		},
	},
	additionalProperties: true,
};

const baseTrainers = [
	trainer("ri.models..trainer.unsloth-lm-finetuning", "Supervised fine-tuning"),
	trainer("ri.models..trainer.dpo-lm-finetuning", "Direct preference optimization"),
	trainer("ri.models..trainer.grpo-lm-finetuning", "Group relative policy optimization"),
	trainer(
		"ri.models..trainer.tabular-regression",
		"Regression",
		"TABULAR_REGRESSION",
		"1.0.0",
		{
			...tabularCustomConfigSchema,
			testMetrics: ["r2", "MAE", "MSE", "RMSE", "pearsonr"],
		},
	),
	trainer(
		"ri.models..trainer.tabular-classification",
		"Classification",
		"TABULAR_CLASSIFICATION",
		"1.0.0",
		tabularCustomConfigSchema,
	),
	trainer("ri.models..trainer.time-series", "Time series forecasting", "TIME_SERIES"),
];

const trainers = [...baseTrainers, ...autogluonTrainers, ...mlTrainers];

const trainerById = (id: string) => trainers.find((item) => item.id === id);

export const customConfigSchemaString = (schema: unknown) =>
	JSON.stringify({
		$schema: "http://json-schema.org/draft-07/schema#",
		type: "object",
		...((schema as Record<string, unknown> | undefined) ?? {}),
	});

const trainerSpecView = <T extends { customConfigSchema?: unknown }>(spec: T) => ({
	...spec,
	customConfigSchema: customConfigSchemaString(spec.customConfigSchema),
});

const defaultTrainers = {
	TIME_SERIES: "ri.models..trainer.time-series",
	TABULAR_REGRESSION: "ri.models..trainer.tabular-regression",
	TABULAR_CLASSIFICATION: "ri.models..trainer.tabular-classification",
	LLM_FINETUNING: "ri.models..trainer.unsloth-lm-finetuning",
};

const trainerCatalog = async () => {
	const stored = await kvGet<{ trainers: typeof trainers; defaults: typeof defaultTrainers }>("models", "trainer-catalog");
	if (stored) return stored;
	const catalog = { trainers, defaults: defaultTrainers };
	await kvSet("models", "trainer-catalog", catalog);
	return catalog;
};

const configVersionView = (version: ModelStudioConfigVersion) => ({
	...version,
	trainer: trainerSpecView({
		...(trainerById(String(version.trainer.trainerId)) ?? {}),
		...version.trainer,
	}),
});

const trainedVersionView = (version: TrainedModelVersion) => ({
	rid: version.rid,
	modelVersionRid: version.modelVersionRid,
	modelRid: version.modelRid,
	version: version.version,
	hidden: false,
	runRid: version.runRid,
	trainerType: version.trainerType,
	runner: version.runner,
	metrics: version.metrics,
	trainedRows: version.trainedRows,
	task: version.artifact?.task ?? version.adapter?.task,
	target: version.artifact?.target ?? version.adapter?.manifest.target,
	features:
		version.artifact?.features ??
		version.adapter?.manifest.features.map((item) => item.name),
	framework: version.adapter?.framework ?? "builtin",
	adapter: version.adapter ? "python" : "builtin",
	schema: version.adapter?.manifest.schema,
	artifactRef: version.adapter?.artifact,
	createdAt: version.createdAt,
	createdBy: version.createdBy,
});

const trainedVersionsOf = (modelRid: string) =>
	[...trainedVersions.values()].filter((item) => item.modelRid === modelRid);

const latestVersionFor = (config: ModelStudioConfig, branch: string | null) =>
	[...config.versions].reverse().find((item) => item.branch === branch) ??
	config.versions.at(-1);

const trainBuiltinVersion = async (
	trainerType: unknown,
	version: ModelStudioConfigVersion,
	modelRid: string,
	run: ModelStudioRun,
	canceled: () => boolean,
): Promise<TrainedModelVersion> => {
	let watcher: ReturnType<typeof setInterval> | undefined;
	const result: TrainingResult = await runTraining(
		trainerType,
		version.workerConfig,
		(experimentRid) => {
			run.experimentRid = experimentRid;
			labelExperiment(experimentRid, {
				modelRid,
				branch: run.branch ?? "master",
				name: `${studioConfigs.get(run.modelStudioConfigRid)?.name ?? "Model Studio"} run ${studioRunsOf(run.modelStudioConfigRid, run.branch).length}`,
			});
			watcher = setInterval(() => {
				if (canceled()) void cancelExperiment(experimentRid);
			}, 50);
		},
	).finally(() => clearInterval(watcher));
	run.settings = result.settings;
	const runRid = run.rid;
	const rid = `ri.models.main.model-version.${uid()}`;
	return {
		rid,
		modelVersionRid: rid,
		modelRid,
		version: trainedVersionsOf(modelRid).length + 1,
		runRid,
		trainerType: result.trainerType,
		runner: result.runner,
		metrics: result.model.metrics,
		trainedRows: result.rows,
		artifact: result.model,
		createdAt: stamp(),
		createdBy: me.id,
	};
};

const trainPythonVersion = async (
	python: PythonTrainerSpec,
	version: ModelStudioConfigVersion,
	modelRid: string,
	run: ModelStudioRun,
): Promise<TrainedModelVersion> => {
	const existing = trainedVersionsOf(modelRid).find((item) => item.adapter);
	const result = await trainFromWorkerConfig(python, version.workerConfig, {
		name: `model ${modelRid.split(".").at(-1)?.slice(0, 8)}`,
		datasetRid: existing?.adapter?.artifact.datasetRid,
		resources: version.resources,
	});
	const { manifest } = result;
	const trainerType = `${python.framework}:${python.task}`;
	const runner = result.runner ?? mlExecutor().id;
	const series: Record<string, { step: number; value: number }[]> = {};
	for (const entry of manifest.history ?? [])
		for (const [name, value] of Object.entries(entry.metrics))
			if (Number.isFinite(value))
				series[name] = [...(series[name] ?? []), { step: entry.step, value }];
	const lastStep = Math.max(0, ...(manifest.history ?? []).map((item) => item.step));
	for (const [name, value] of Object.entries(manifest.metrics))
		if (Number.isFinite(value) && !series[name])
			series[name] = [{ step: lastStep, value }];
	run.experimentRid = await recordExperiment({
		modelRid,
		name: `${trainerType} run`,
		status: "SUCCEEDED",
		tags: [trainerType, runner],
		parameters: { estimator: manifest.estimator, ...manifest.params },
		series,
		summaryMetrics: Object.keys(manifest.metrics),
		tables: {
			metrics: {
				description: "final validation metrics",
				rows: Object.entries(manifest.metrics).map(([name, value]) => ({ name, value })),
			},
			...(manifest.history?.length
				? {
						history: {
							description: "metrics logged per epoch or step",
							rows: manifest.history.map((item) => ({ step: item.step, ...item.metrics })),
						},
					}
				: {}),
		},
	});
	return registerVersion({
		modelRid,
		runRid: run.rid,
		trainerType,
		runner,
		metrics: result.manifest.metrics,
		trainedRows: result.manifest.trainedRows,
		adapter: result.ref,
	});
};

export const registerVersion = (
	input: Pick<
		TrainedModelVersion,
		| "modelRid"
		| "runRid"
		| "trainerType"
		| "runner"
		| "metrics"
		| "trainedRows"
		| "adapter"
		| "artifact"
	>,
) => {
	const rid = `ri.models.main.model-version.${uid()}`;
	const created: TrainedModelVersion = {
		...input,
		rid,
		modelVersionRid: rid,
		version: trainedVersionsOf(input.modelRid).length + 1,
		createdAt: stamp(),
		createdBy: me.id,
	};
	return created;
};

export const commitVersion = async (created: TrainedModelVersion) => {
	trainedVersions.set(created.rid, created);
	await saveStudioData();
	return created;
};

export const trainedVersionOf = (rid: string) => trainedVersions.get(rid);

export const modelVersionsOf = (modelRid: string) =>
	trainedVersionsOf(modelRid);

export const versionView = trainedVersionView;

export const predictWithVersion = async (
	target: TrainedModelVersion,
	rows: Record<string, unknown>[],
	options?: PredictOptions,
) => (await bindModel(target)).predict(rows, options);

const finishTraining = async (
	run: ModelStudioRun,
	version: ModelStudioConfigVersion | undefined,
) => {
	const build = buildRuns.find((item) => item.buildRid === run.buildRid);
	const conclude = async (
		outcome: "SUCCEEDED" | "FAILED" | "CANCELED",
		failure?: string,
	) => {
		const canceled = build?.status === "CANCELED";
		const status = canceled ? "CANCELED" : outcome;
		const error = canceled ? undefined : failure;
		const finished = stamp();
		run.status = status;
		run.finishedAt = finished;
		if (error) run.error = error;
		if (build) {
			build.status = status;
			build.finishedAt = finished;
			if (error) build.error = error;
			if (status === "SUCCEEDED")
				build.jobDetails = JSON.stringify({ type: "noErrors", noErrors: {} });
		}
		await Promise.all([saveStudioData(), saveBuildRuns()]);
	};
	try {
		if (!version) throw new Error("the config has no versions to launch");
		const trainerId = String(version.trainer.trainerId);
		const trainerType = trainerById(trainerId)?.type;
		const modelRid =
			outputModelRidOf(version.workerConfig) ??
			`ri.models.main.model.${uid()}`;
		const python = mlTrainerById(trainerId);
		const created = python
			? await trainPythonVersion(python.python, version, modelRid, run)
			: await trainBuiltinVersion(
					trainerType,
					version,
					modelRid,
					run,
					() => build?.status === "CANCELED",
				);
		if (build?.status === "CANCELED") return conclude("CANCELED");
		const rid = created.rid;
		trainedVersions.set(rid, created);
		run.modelRid = modelRid;
		run.modelVersionRid = rid;
		run.metrics = created.metrics;
		run.runner = created.runner;
		run.resolvedOutputs = [{ output: { modelRid, modelVersionRid: rid } }];
		await conclude("SUCCEEDED");
	} catch (error) {
		await conclude(
			"FAILED",
			error instanceof Error ? error.message : String(error),
		);
	}
};

const runView = (run: ModelStudioRun) => {
	const build = buildRuns.find((item) => item.buildRid === run.buildRid);
	return build && run.status === "RUNNING" && build.status === "CANCELED"
		? { ...run, status: "CANCELED", finishedAt: build.finishedAt }
		: run;
};

const trainingTasks = new Map<string, Promise<void>>();

const launchTraining = async (
	studioRid: string,
	config: ModelStudioConfig,
	branch: string | null,
	request: Record<string, unknown> | undefined,
) => {
	const version = latestVersionFor(config, branch);
	const buildRid = `ri.build2.main.build.${uid()}`;
	const jobRid = `ri.build2.main.job.${uid()}`;
	const started = stamp();
	const sequence =
		[...studioRuns.values()].filter(
			(item) => item.modelStudioConfigRid === config.rid,
		).length + 1;
	const run: ModelStudioRun = {
		...request,
		rid: `ri.models.main.model-studio-run.${uid()}`,
		buildRid,
		jobRid,
		configRid: config.rid,
		configVersion: version?.version ?? 1,
		configVersionRunSequence: sequence,
		started,
		status: "RUNNING",
		resolvedOutputs: [],
		modelStudioRid: studioRid,
		modelStudioConfigRid: config.rid,
		modelStudioConfigVersionRid: version?.rid ?? "",
		branch,
		createdAt: started,
		createdBy: me.id,
	};
	studioRuns.set(run.rid, run);
	buildRuns.push({
		buildRid,
		jobRid,
		datasetRid: studioRid,
		branch: branch ?? "master",
		status: "RUNNING",
		startedAt: started,
		finishedAt: started,
	});
	await Promise.all([saveStudioData(), saveBuildRuns()]);
	const task = finishTraining(run, version).finally(() =>
		trainingTasks.delete(run.rid),
	);
	trainingTasks.set(run.rid, task);
	return run;
};

export const trainedArtifactOf = (versionRid: string) =>
	trainedVersions.get(versionRid)?.artifact;

export const settleTraining = () =>
	Promise.all([...trainingTasks.values()]).then(() => undefined);

const configView = (config: ModelStudioConfig) => ({
	...config,
	configRid: config.rid,
	versions: config.versions.map(configVersionView),
});

const ensureStudioResource = (studio: ModelStudio) => {
	if (resources.some((item) => item.rid === studio.rid)) return;
	resources.push({
		rid: studio.rid,
		name: studio.name,
		type: "model-studio",
		parent: studio.parentRid,
		createdBy: studio.createdBy,
		createdAt: studio.createdAt,
		updatedAt: studio.createdAt,
	});
	scheduleFlush();
};

const createStudioVersion = async (
	modelStudioRid: string,
	config: ModelStudioConfig,
	request: Record<string, unknown>,
) => {
	const time = stamp();
	const selectedTrainer =
		trainerById(String(request.trainerId ?? "")) ?? trainers[0];
	const version: ModelStudioConfigVersion = {
		rid: `ri.models.main.model-studio-config-version.${uid()}`,
		modelStudioConfigRid: config.rid,
		modelStudioRid,
		version: config.versions.length + 1,
		branch: null,
		trainer: {
			trainerId: selectedTrainer.id,
			id: selectedTrainer.id,
			version: selectedTrainer.version,
		},
		workerConfig:
			(request.workerConfig as Record<string, unknown> | undefined) ?? {
				inputs: {},
				outputs: {},
				customConfig: {
					presets: "medium_quality",
					metric: "mean_squared_error",
					time_limit: 7200,
				},
				name: config.name,
			},
		resources:
			(request.resources as Record<string, unknown> | undefined) ?? {
				cpu: "1",
				memory: "8G",
				gpu: null,
				resourceQueue: null,
			},
		changelog: typeof request.changelog === "string" ? request.changelog : "",
		created: { time, userId: me.id },
		branchIdentifier: request.branchIdentifier,
	};
	const primitiveBranch = request.branch ?? request.globalBranchRid;
	version.branch = branchKey(primitiveBranch);
	const branchIdentifier = request.branchIdentifier as
		| { global?: { nonDefault?: string } }
		| undefined;
	version.branch = version.branch ?? branchKey(branchIdentifier?.global?.nonDefault);
	config.versions.push(version);
	await saveStudioData();
	return configVersionView(version);
};

export const studioConfigsOf = (studioRid: string) =>
	[...studioConfigs.values()].filter((item) => item.modelStudioRid === studioRid);

export const studioConfigOf = (studioRid: string, configRid: string) => {
	const config = studioConfigs.get(configRid);
	return config?.modelStudioRid === studioRid ? config : undefined;
};

export const studioRebaseState = (
	config: ModelStudioConfig,
	sourceBranch: string | null,
	targetBranch: string | null,
) => {
	const own = config.versions.filter((item) => item.branch === sourceBranch);
	const source = own.at(-1);
	const target = config.versions.findLast((item) => item.branch === targetBranch);
	const base = own.findLast((item) => item.rebasedFrom) ?? own[0];
	const needsRebase =
		sourceBranch !== targetBranch && !!base && !!target && target.version > base.version;
	return { source, target, needsRebase };
};

export const studioRunsOf = (configRid: string, branch: string | null) =>
	[...studioRuns.values()]
		.filter(
			(item) =>
				item.modelStudioConfigRid === configRid &&
				(item.branch ?? null) === branch,
		)
		.map(runView)
		.reverse();

export const studioRunByJob = (jobRid: string) => {
	const run = [...studioRuns.values()].find((item) => item.jobRid === jobRid);
	return run ? runView(run) : undefined;
};

export const studioVersionOf = (rid: string) =>
	[...studioConfigs.values()]
		.flatMap((config) => config.versions)
		.find((item) => item.rid === rid);

export const experimentOfVersion = (modelVersionRid: string) => {
	const run = [...studioRuns.values()].find(
		(item) => item.modelVersionRid === modelVersionRid,
	);
	const experimentRid = run?.experimentRid;
	return typeof experimentRid === "string"
		? { run, experiment: peekExperiment(experimentRid) }
		: undefined;
};

export const studioTrainerOf = (id: string) => trainerById(id);

const svc: Service = {
	name: "models",
	prefix: PREFIX,
	handle: async ({ path, method, url, body }) => {
		await loadedStudioData;
		const rest = path.slice(PREFIX.length).replace(/\/+$/, "");
		const parts = rest.split("/").filter(Boolean);
		const [root, ver, a, b, c, d] = parts;

		if (root === "studio") {
			if (method === "GET" && ver === "trainers" && a) {
				const found = (await trainerCatalog()).trainers.find((item) => item.id === decodeURIComponent(a));
				return found && (!b || found.version === decodeURIComponent(b))
					? json(trainerSpecView(found))
					: notFound(b ?? a);
			}
			if (method === "GET" && ver === "trainers")
				return json((await trainerCatalog()).trainers.map(trainerSpecView));
			if (method === "GET" && ver === "default-trainers")
				return json((await trainerCatalog()).defaults);
			if (method === "POST" && ver === "registered-trainers" && parts.length === 2) {
				const req = await body();
				const rid = `ri.models.main.registered-trainer.${uid()}`;
				const item = {
					...req,
					rid,
					trainerRid: rid,
					createdAt: stamp(),
					createdBy: me.id,
					versions: [],
				};
				registeredTrainers.set(rid, item);
				await saveStudioData();
				return json(item);
			}
			if (ver === "registered-trainers" && a) {
				const rid = decodeURIComponent(a);
				const item = registeredTrainers.get(rid);
				if (!item) return notFound(rid);
				if (method === "GET" && parts.length === 3) return json(item);
				if (method === "PUT" && b === "validate" && parts.length === 4)
					return json({ valid: true, errors: [] });
				if (method === "POST" && b === "version" && parts.length === 4) {
					const req = await body();
					const versions = Array.isArray(item.versions) ? item.versions : [];
					const version = { ...req, version: versions.length + 1, createdAt: stamp() };
					item.versions = [...versions, version];
					await saveStudioData();
					return json(version);
				}
			}
			if (method === "POST" && parts.length === 1) {
				const req = await body();
				const rid = `ri.models.main.model-studio.${uid()}`;
				const studio: ModelStudio = {
					...req,
					rid,
					modelStudioRid: rid,
					name: req?.name ?? "Untitled Model Studio",
					parentRid: req?.parentRid ?? null,
					createdAt: stamp(),
					createdBy: me.id,
				};
				studios.set(rid, studio);
				ensureStudioResource(studio);
				await saveStudioData();
				return json({ modelStudio: studio });
			}
			const studioRid = decodeURIComponent(ver ?? "");
			if (!studios.has(studioRid) && MODEL_STUDIO_RID.test(studioRid)) {
				const implicit: ModelStudio = {
					rid: studioRid,
					modelStudioRid: studioRid,
					name: studioRid,
					parentRid: null,
					createdAt: stamp(),
					createdBy: me.id,
				};
				studios.set(studioRid, implicit);
				ensureStudioResource(implicit);
			}
			const foundStudio = studios.get(studioRid);
			if (!foundStudio) return notFound(studioRid);
			if (method === "GET" && parts.length === 2) return json(foundStudio);
			if (method === "GET" && a === "configs") {
				const all = [...studioConfigs.values()].filter(
					(item) => item.modelStudioRid === studioRid,
				);
				const result = paginate(
					all.map(configView),
					url.searchParams.get("pageToken"),
					Number(url.searchParams.get("pageSize") ?? 100),
				);
				return json({ configs: result.values, nextPageToken: result.nextPageToken });
			}
			if (method === "GET" && a === "runs") {
				const result = paginate(
					[...studioRuns.values()]
						.filter((item) => item.modelStudioRid === studioRid)
						.map(runView),
					url.searchParams.get("pageToken"),
					Number(url.searchParams.get("pageSize") ?? 100),
				);
				return json({ runs: result.values, nextPageToken: result.nextPageToken });
			}
			if (method === "POST" && a === "config" && !b) {
				const req = await body();
				const rid = `ri.models.main.model-studio-config.${uid()}`;
				const config: ModelStudioConfig = {
					...req,
					rid,
					modelStudioConfigRid: rid,
					modelStudioRid: studioRid,
					name: req?.name ?? "model-config",
					createdAt: stamp(),
					createdBy: me.id,
					versions: [],
				};
				studioConfigs.set(rid, config);
				await saveStudioData();
				return json({ config: configView(config) });
			}
			if (a !== "config" || !b) return undefined;
			const configRid = decodeURIComponent(b);
			const config = studioConfigs.get(configRid);
			if (!config || config.modelStudioRid !== studioRid)
				return MODEL_STUDIO_CONFIG_RID.test(configRid)
					? json(null)
					: notFound(configRid);
			const runBranch = branchKey(url.searchParams.get("branch"));
			if (method === "GET" && parts.length === 4) return json(configView(config));
			if (method === "GET" && c === "branches") {
				const branches = [
					...new Set(config.versions.map((item) => item.branch).filter(Boolean)),
				].map((rid) => ({
					globalBranch: { rid },
					configVersions: {
						configVersions: config.versions
							.filter((item) => item.branch === rid)
							.map(configVersionView),
					},
				}));
				return json({ branches });
			}
			if (method === "GET" && c === "version" && !d) {
				const branch = branchKey(url.searchParams.get("branch"));
				const found = [...config.versions]
					.reverse()
					.find((item) => item.branch === branch);
				return json(found ? configVersionView(found) : null);
			}
			if (method === "GET" && c === "version" && d && (d === "runs" || parts[6] === "runs")) {
				const version = d === "runs" ? undefined : config.versions.find(
					(item) => String(item.version) === d || item.rid === d,
				);
				if (d !== "runs" && !version) return notFound(d);
				const result = paginate(
					[...studioRuns.values()]
						.filter((item) => version
							? item.modelStudioConfigVersionRid === version.rid
							: item.modelStudioConfigRid === configRid)
						.filter((item) => runBranch === null || item.branch === runBranch)
						.map(runView),
					url.searchParams.get("pageToken"),
					Number(url.searchParams.get("pageSize") ?? 100),
				);
				return json({ runs: result.values, nextPageToken: result.nextPageToken });
			}
			if (method === "GET" && c === "version" && d) {
				const version = config.versions.find(
					(item) => String(item.version) === d || item.rid === d,
				);
				return json(version ? configVersionView(version) : null);
			}
			if (method === "GET" && c === "versions") {
				const branch = branchKey(url.searchParams.get("branch"));
				const result = paginate(
					config.versions.filter((item) => item.branch === branch || branch === null),
					url.searchParams.get("pageToken"),
					Number(url.searchParams.get("pageSize") ?? 100),
				);
				return json({
					configVersions: result.values.map(configVersionView),
					nextPageToken: result.nextPageToken,
				});
			}
			if (method === "GET" && c === "runs") {
				const result = paginate(
					[...studioRuns.values()]
						.filter((item) => item.modelStudioConfigRid === configRid)
						.filter((item) => runBranch === null || item.branch === runBranch)
						.map(runView),
					url.searchParams.get("pageToken"),
					Number(url.searchParams.get("pageSize") ?? 100),
				);
				return json({ runs: result.values, nextPageToken: result.nextPageToken });
			}
			if (method === "GET" && c === "global-branch" && d) {
				if (parts[6] !== "checks") return json({ checks: [], allowed: true });
				const branch = decodeURIComponent(d);
				const exists = config.versions.some((item) => item.branch === branch);
				return json({ checks: [{ type: "CONFIG_VERSION_EXISTS", passed: exists }], allowed: exists });
			}
			if (method === "POST" && c === "rebase") {
				const request = (await body()) ?? {};
				const sourceBranch = branchFromIdentifier(request.sourceBranch);
				const targetBranch = branchFromIdentifier(request.targetBranch);
				const { source, target, needsRebase } = studioRebaseState(config, sourceBranch, targetBranch);
				const conflicts = needsRebase ? ["config"] : [];
				if (d === "status") return json({ needsRebase, conflicts });
				if (!source) return notFound(String(sourceBranch));
				if (needsRebase && !request.strategy)
					return json({ errorCode: "CONFLICT", errorName: "Default:Conflict", errorInstanceId: crypto.randomUUID(), parameters: {} }, { status: 409 });
				if (request.strategy && request.strategy !== "TAKE_TARGET" && request.strategy !== "KEEP_SOURCE")
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", errorInstanceId: crypto.randomUUID(), parameters: { strategy: request.strategy } }, { status: 400 });
				if (needsRebase && target) {
					const kept = request.strategy === "TAKE_TARGET" ? target : source;
					config.versions.push({ ...kept, branchIdentifier: source.branchIdentifier, rid: `ri.models.main.model-studio-config-version.${uid()}`, version: config.versions.length + 1, branch: sourceBranch, rebasedFrom: target.rid, created: { time: stamp(), userId: me.id } });
					await saveStudioData();
				}
				return json({ needsRebase: false, conflicts: [] });
			}
			if (method === "POST" && c === "launch") {
				const run = await launchTraining(
					studioRid,
					config,
					branchKey(url.searchParams.get("branch")),
					await body(),
				);
				return json({ ...run, run });
			}
			if (method === "POST" && parts.length === 4) {
				const req = await body();
				const version = await createStudioVersion(studioRid, config, {
					...req,
					branch: url.searchParams.get("branch"),
				});
				return json(version);
			}
		}

		if (root === "models" || root === "model-catalog") {
			if (parts.length === 1 || a === "search") {
				const pageSize = Number(url.searchParams.get("pageSize") ?? 50);
				const all = [...variants.values()].map(modelView);
				return json({
					values: all.slice(0, pageSize),
					models: all.slice(0, pageSize),
					nextPageToken: null,
				});
			}
			const rid = decodeURIComponent(ver);
			if (method === "POST" && a === "predict") {
				const req = await body();
				const target = req?.modelVersionRid
					? trainedVersions.get(String(req.modelVersionRid))
					: trainedVersionsOf(rid).at(-1);
				if (!target || target.modelRid !== rid) return notFound(rid);
				const rows: Record<string, unknown>[] = Array.isArray(req?.rows)
					? req.rows
					: [];
				try {
					const options: PredictOptions = {
						probabilities: req?.probabilities !== false,
						...(typeof req?.maxNewTokens === "number"
							? { maxNewTokens: req.maxNewTokens }
							: {}),
					};
					const { predictions, probabilities } = await predictWithVersion(
						target,
						rows,
						options,
					);
					return json({
						modelVersionRid: target.rid,
						predictions,
						...(probabilities ? { probabilities } : {}),
					});
				} catch (error) {
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Default:InvalidArgument",
							errorInstanceId: uid(),
							parameters: {
								message: error instanceof Error ? error.message : String(error),
							},
						},
						{ status: 400 },
					);
				}
			}
			const found = variants.get(rid);
			if (!found) {
				if (!MODEL_RID.test(rid) || method !== "GET") return notFound(rid);
				const trained = trainedVersionsOf(rid);
				if (a === "versions")
					return json({
						values: trained.map(trainedVersionView),
						nextPageToken: null,
					});
				return json({
					rid,
					modelRid: rid,
					name: rid,
					description: "",
					tags: [],
					versions: trained.map((item) => item.rid),
					createdAt: trained[0]?.createdAt ?? stamp(),
					createdBy: me.id,
				});
			}
			if (a === "versions")
				return json({
					values: [
						...versionsOf(rid),
						...trainedVersionsOf(rid).map(trainedVersionView),
					],
					nextPageToken: null,
				});
			return json(modelView(found));
		}

		if (root === "objectives") return json({});

		if (root !== "model" || (ver !== "v2" && ver !== "v3")) return undefined;

		if (method === "GET" && a === "variant" && b)
			return variants.has(b) ? json(variants.get(b)) : notFound(b);

		if (a === "variants") {
			if (method === "DELETE") {
				const versioned = new Set([...versions.values()].map((version) => version.modelVariantRid));
				const orphans = [...variants.values()].filter((variant) =>
					variant.createdBy === me.id && !versioned.has(variant.rid),
				);
				if (url.searchParams.get("deleteOrphans") === "true") {
					for (const variant of orphans) variants.delete(variant.rid);
					await saveCatalog();
				} else return json({ deleted: [], orphans: orphans.map((variant) => variant.rid) });
				return json({ deleted: orphans.map((variant) => variant.rid) });
			}
			const req = await body();
			const tags: string[] = req?.tags ?? [];
			const rids: string[] | undefined = req?.modelVariantRids;
			const items = [...variants.values()]
				.filter((v) => !rids || rids.includes(v.rid))
				.filter((v) => tags.every((t) => v.tags.includes(t)));
			const result = paginate(
				items,
				req?.pageToken ?? null,
				Number(req?.pageSize ?? 50),
			);
			return json({
				modelVariants: toMap(result.values),
				nextPageToken: result.nextPageToken,
			});
		}

		if (method === "POST" && parts.length === 2 && ver === "v2") {
			const req = await body();
			const rid = `ri.models.main.model-variant.${uid()}`;
			const displayName = req?.displayName ?? req?.name ?? "Untitled model";
			const variant: Variant = {
				...req,
				rid,
				modelVariantRid: rid,
				name: displayName,
				displayName,
				modelType: req?.modelType ?? { type: "concrete", concrete: {} },
				description: req?.description ?? "",
				tags: req?.tags ?? [],
				createdAt: stamp(),
				createdBy: me.id,
				modelVersionRids: [],
			};
			variants.set(rid, variant);
			await saveCatalog();
			return json(variant);
		}

		if (method === "POST" && a === "variant" && b) {
			const found = variants.get(b);
			if (!found) return notFound(b);
			Object.assign(found, await body());
			if (typeof found.displayName === "string") found.name = found.displayName;
			await saveCatalog();
			return json(found);
		}

		if (a === "config" || (b === "version" && d === "config")) {
			if (
				method === "GET" &&
				a === "config" &&
				b === "variant" &&
				d === "published"
			) {
				const latest = [...configs.values()]
					.filter((x) => x.modelVariantRid === c && x.published)
					.sort((x, y) =>
						String(y.publishedAt).localeCompare(String(x.publishedAt)),
					)[0];
				return json(latest?.configRid ?? null);
			}
			if (method === "GET" && a === "config" && c === "draft")
				return json(
					Object.fromEntries(
						configsOf(b)
							.filter((x) => !x.published)
							.map((x) => [x.configRid, x.lastUpdatedAt]),
					),
				);
			if (method === "GET" && a === "config" && c === "published")
				return json(publishedMap(publishedOf(b)));
			if (method === "GET" && b === "version")
				return json(publishedMap(publishedOf(c)));
			if (method === "PUT" && a === "config" && b) {
				const version = versions.get(b);
				if (!version) return notFound(b);
				const rid = `ri.models.main.model-config.${uid()}`;
				const branchedFrom = url.searchParams.get("branchedFrom");
				const source = branchedFrom ? configs.get(branchedFrom) : undefined;
				const config: Config = {
					rid,
					configRid: rid,
					modelVariantRid: version.modelVariantRid,
					modelVersionRid: b,
					published: false,
					branchedFrom,
					createdAt: stamp(),
					createdBy: me.id,
					lastUpdatedAt: stamp(),
					configData: structuredClone(source?.configData ?? emptyConcrete()),
					publishStatus: { type: "draft", draft: {} },
				};
				configs.set(rid, config);
				await saveCatalog();
				return json(rid);
			}
			if (a === "config" && b) {
				const config = configs.get(b);
				if (!config) return notFound(b);
				if (method === "GET") return json(config);
				if (method === "POST" && c === "publish") {
					if (config.published) return json(true);
					const req = await body();
					const nextVersion = publishedOf(config.modelVersionRid).length + 1;
					config.published = true;
					config.publishedAt = stamp();
					config.lastUpdatedAt = config.publishedAt;
					config.publishStatus = {
						type: "published",
						published: {
							version: nextVersion,
							message: req?.message,
							publishedBy: me.id,
						},
					};
					await saveCatalog();
					return json(true);
				}
				if (method === "POST") {
					if (config.published) return json(config);
					const req = await body();
					if (req?.type) applyConfigDiff(config, req);
					else Object.assign(config, req);
					await saveCatalog();
					return json(config);
				}
			}
			return undefined;
		}

		if (ver === "v3" && a === "versions") {
			const req = await body();
			const rids: string[] = req?.modelVersionRids ?? [];
			return json(
				page(
					"modelVersions",
					toMap(
						rids.map((r) => versions.get(r)).filter((x) => x !== undefined),
					),
				),
			);
		}

		if (ver === "v3" && a === "bulk" && b === "version") {
			const req = await body();
			const rids: string[] = req?.modelVersionRids ?? [];
			return json(
				page(
					"modelVersions",
					toMap(
						rids.map((r) => versions.get(r)).filter((x) => x !== undefined),
					),
				),
			);
		}

		if (ver === "v3" && a === "codegen") {
			if (method !== "POST") return json({ models: {} });
			const req = await body();
			const rids: string[] = req?.modelVersionRids ?? [];
			const models = rids.flatMap((rid) => {
				const version = versions.get(rid);
				if (!version?.data) return [];
				return [[rid, {
					modelVersionRid: rid,
					modelVariantRid: version.modelVariantRid,
					displayName: variants.get(version.modelVariantRid)?.displayName,
					locator: version.locator,
					data: version.data,
				}]];
			});
			return json({ models: Object.fromEntries(models) });
		}

		if (a === "version" && b) {
			const found = versions.get(b);
			if (!found) return notFound(b);
			if (c === "hide" || c === "unhide") {
				found.hidden = c === "hide";
				await saveCatalog();
				return json(found);
			}
			if (method === "POST") {
				Object.assign(found, await body());
				await saveCatalog();
				return json(found);
			}
			return json(found);
		}

		if (method === "PUT" && b === "tag") {
			const found = variants.get(a);
			if (!found) return notFound(a);
			const tag = (await body())?.tag;
			if (typeof tag === "string" && !found.tags.includes(tag))
				found.tags.push(tag);
			await saveCatalog();
			return json(found);
		}

		if (method === "DELETE" && b === "tag") {
			const found = variants.get(a);
			if (!found) return notFound(a);
			const tag = (await body())?.tag;
			found.tags = found.tags.filter((t) => t !== tag);
			await saveCatalog();
			return json(found);
		}

		if (method === "POST" && a && !b) {
			const variant = variants.get(a);
			if (!variant) return notFound(a);
			const req = await body();
			const rid = `ri.models.main.model-version.${uid()}`;
			const version: Version = {
				...req,
				rid,
				modelVariantRid: a,
				modelVersionRid: rid,
				version: versionsOf(a).length + 1,
				hidden: false,
				locator: req?.locator ?? {},
				data: versionDataOf(req),
				createdAt: stamp(),
				createdBy: me.id,
			};
			versions.set(rid, version);
			variant.modelVersionRids.push(rid);
			await saveCatalog();
			return json(version);
		}

		if (method === "GET" && a && b === "versions") {
			if (!variants.has(a)) return notFound(a);
			const result = paginate(
				versionsOf(a),
				url.searchParams.get("pageToken"),
				Number(url.searchParams.get("maxPageSize") ?? 100),
			);
			return json({
				modelVersions: toMap(result.values),
				nextPageToken: result.nextPageToken,
			});
		}

		if (method === "GET" && a && b === "version" && c) {
			const trained = trainedVersions.get(c);
			if (trained) return json(trainedVersionView(trained));
			const found = versions.get(c);
			return found ? json(found) : json(null);
		}

		if (method === "GET" && a) {
			const trained = trainedVersions.get(a);
			if (trained) return json(trainedVersionView(trained));
			const found = versions.get(a);
			return found ? json(found) : notFound(a);
		}

		return undefined;
	},
};

const handlePrefix = (prefix: string, stripTo: string) => ({ path, method, url, body }: any) => {
		const rest = path.slice(prefix.length).replace(/\/+$/, "");
		const adjustedPath = stripTo + rest;
		return svc.handle({ path: adjustedPath, method, url, body } as any);
};

export const aiFdeModels: Service = {
	name: "ai-fde-models",
	prefix: "/ai-fde/api/model",
	handle: handlePrefix("/ai-fde/api/model", "/models/api/model"),
};

export const opusModels: Service = {
	name: "opus-models",
	prefix: "/opus-server/api/model",
	handle: handlePrefix("/opus-server/api/model", "/models/api/model"),
};

export const objectivesSvc: Service = {
	name: "objectives",
	prefix: "/objectives",
	handle: handlePrefix("/objectives", "/models/api/objectives"),
};

export const deploymentManagementSvc: Service = {
	name: "deployment-management",
	prefix: "/deployment/management",
	handle: handlePrefix("/deployment/management", "/models/api/deployment/management"),
};

export default svc;
