import { kvGet, kvWriter } from "../db";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { workerBundle } from "./compute/bundle";
import { cancelJob, outputText, releaseOutputs, type ProviderId, providerInfo, submitJob } from "./compute";
import {
	type ExperimentParams,
	numberOr,
	type PreparedData,
	type SearchResult,
	type SettingResult,
	searchModels,
} from "./model-search";
import { type Metrics, taskOfTrainerType, type TrainedModel } from "./model-training";
import { trainingRunner } from "./training-runner";

export type { ExperimentParams, SettingResult } from "./model-search";

export const ROW_LIMIT = 100_000;

type Dataset = {
	rid: string;
	columnMapping: Record<string, string[]>;
	ignoreColumns: string[];
	selectColumns: string[];
};

const strings = (value: unknown) =>
	Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const datasetsOf = (value: unknown): Dataset[] => {
	if (!isRecord(value)) return [];
	const dataset = value.dataset;
	if (isRecord(dataset) && typeof dataset.rid === "string")
		return [
			{
				rid: dataset.rid,
				columnMapping: isRecord(dataset.columnMapping)
					? Object.fromEntries(
							Object.entries(dataset.columnMapping).map(([key, names]) => [
								key,
								strings(names),
							]),
						)
					: {},
				ignoreColumns: strings(dataset.ignoreColumns),
				selectColumns: strings(dataset.selectColumns),
			},
		];
	const nested = value.oneOf ?? value.groupOf;
	if (isRecord(nested)) return Object.values(nested).flatMap(datasetsOf);
	return [];
};

export const inputDatasetOf = (workerConfig: Record<string, unknown>) =>
	Object.values(
		isRecord(workerConfig.inputs) ? workerConfig.inputs : {},
	).flatMap(datasetsOf)[0];

export const outputModelRidOf = (workerConfig: Record<string, unknown>) => {
	for (const output of Object.values(
		isRecord(workerConfig.outputs) ? workerConfig.outputs : {},
	)) {
		if (!isRecord(output) || !isRecord(output.model)) continue;
		if (typeof output.model.modelRid === "string" && output.model.modelRid)
			return output.model.modelRid;
	}
	return undefined;
};

export type ExperimentStatus =
	| "QUEUED"
	| "RUNNING"
	| "SUCCEEDED"
	| "FAILED"
	| "CANCELLED";

export type ExperimentRun = {
	rid: string;
	status: ExperimentStatus;
	trainerType: string;
	runner: string;
	computeJobId?: string;
	modelRid?: string | null;
	branch?: string;
	name?: string;
	datasetRid: string | null;
	target: string | null;
	params: ExperimentParams;
	progress: number;
	queuedAt: string;
	startedAt: string | null;
	finishedAt: string | null;
	rows: number;
	settings: SettingResult[];
	best: {
		index: number;
		params: Record<string, unknown>;
		metrics: Metrics;
		model: TrainedModel;
	} | null;
	error: string | null;
};

export type TrainingResult = {
	runner: string;
	trainerType: string;
	rows: number;
	model: TrainedModel;
	experimentRid?: string;
	settings?: SettingResult[];
};

const MAX_RUNS = 200;
const NAMESPACE = "model-experiments";
const GRID_KEYS = [
	"features",
	"maxTrainRows",
	"horizon",
	"algorithm",
	"trees",
	"maxDepth",
	"minLeaf",
	"learningRate",
	"k",
	"iterations",
];

class CancelledError extends Error {}

const experiments = new Map<string, ExperimentRun>();
const tasks = new Map<string, Promise<void>>();
const cancelled = new Set<string>();
let loading: Promise<void> | undefined;

const save = kvWriter(NAMESPACE, "runs", () => [...experiments.values()]);

const ready = () => {
	loading ??= kvGet<ExperimentRun[]>(NAMESPACE, "runs")
		.then((saved) => {
			for (const run of saved ?? []) {
				if (run.status === "QUEUED" || run.status === "RUNNING") {
					run.status = "FAILED";
					run.error = "the server restarted while the run was in progress";
					run.finishedAt = new Date().toISOString();
				}
				experiments.set(run.rid, run);
			}
		})
		.catch(() => undefined);
	return loading;
};

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const paramsOf = (custom: Record<string, unknown>): ExperimentParams => {
	const grid: Record<string, unknown[]> = {};
	for (const [key, values] of Object.entries(
		isRecord(custom.grid) ? custom.grid : {},
	)) {
		if (!GRID_KEYS.includes(key))
			throw new Error(`the grid parameter "${key}" is not supported`);
		if (!Array.isArray(values) || !values.length)
			throw new Error(`the grid parameter "${key}" needs a non-empty list`);
		grid[key] = values;
	}
	const folds = Math.floor(numberOr(custom.folds, 1));
	if (folds < 1 || folds > 20) throw new Error("folds must be between 1 and 20");
	const validationFraction = numberOr(custom.validationFraction, 0.2);
	if (validationFraction <= 0 || validationFraction >= 1)
		throw new Error("validationFraction must be between 0 and 1");
	return {
		grid,
		folds,
		seed: Math.floor(numberOr(custom.seed, 42)),
		validationFraction,
	};
};

const prepare = async (
	trainerType: unknown,
	workerConfig: Record<string, unknown>,
	run: ExperimentRun,
) => {
	const runner = await trainingRunner();
	run.runner = runner;
	const unset = providerInfo(runner).missing;
	if (unset.length)
		throw new Error(
			`the ${runner} training runner is not configured, set ${unset.join(", ")} or switch the training runner to local in the control panel`,
		);
	const task = taskOfTrainerType(trainerType);
	if (!task)
		throw new Error(
			`the local runner trains tabular regression, tabular classification and time series trainers, not ${String(trainerType)}`,
		);
	const input = inputDatasetOf(workerConfig);
	if (!input) throw new Error("the config version has no dataset input");
	const target = input.columnMapping.target_column?.[0];
	if (!target) throw new Error("the dataset input has no target_column mapping");
	run.datasetRid = input.rid;
	run.target = target;
	const result = await execute(limit(scan(input.rid), ROW_LIMIT)).catch(
		(error: unknown) => {
			throw new Error(
				`the input dataset ${input.rid} could not be read: ${error instanceof Error ? error.message : String(error)}`,
			);
		},
	);
	const columns = result.columns.map((column) => column.name);
	const rows = result.rows as unknown[][];
	run.rows = rows.length;
	if (!rows.length) throw new Error("the input dataset has no rows");
	const time = input.columnMapping.time_column?.[0];
	const explicit =
		input.columnMapping.feature_columns?.length || input.selectColumns.length;
	const base = input.columnMapping.feature_columns?.length
		? input.columnMapping.feature_columns
		: input.selectColumns.length
			? input.selectColumns
			: columns.filter((name) => !input.ignoreColumns.includes(name));
	const features = base
		.filter((name) => name !== target)
		.filter((name) => explicit || name !== time);
	const missing = [target, ...features, ...(time ? [time] : [])].find(
		(name) => !columns.includes(name),
	);
	if (missing)
		throw new Error(
			`column "${missing}" is not in the input dataset, available columns: ${columns.join(", ")}`,
		);
	const custom = isRecord(workerConfig.customConfig)
		? workerConfig.customConfig
		: {};
	return {
		task,
		columns,
		rows,
		target,
		features,
		time,
		horizon: typeof custom.horizon === "number" ? custom.horizon : undefined,
	};
};

const checkCancelled = (run: ExperimentRun) => {
	if (cancelled.has(run.rid)) throw new CancelledError();
};

const searchRemotely = async (
	run: ExperimentRun,
	prepared: PreparedData,
	trainerType: unknown,
) => {
	const { job, done } = await submitJob(
		{
			label: `train ${run.rid}`,
			workload: "training",
			runtime: "node",
			command: ["node", "train.mjs"],
			files: {
				"train.mjs": await workerBundle("train-worker"),
				"input.json": JSON.stringify({ prepared, params: run.params, trainerType }),
			},
			outputs: [{ path: "result.json" }],
			resources: { cpu: 2, memoryMb: 4096, timeoutS: 3600 },
		},
		run.runner as ProviderId,
	);
	run.computeJobId = job.id;
	await save();
	const stop = setInterval(() => {
		if (cancelled.has(run.rid)) cancelJob(job.id).catch(() => undefined);
	}, 500);
	const finished = await done.finally(() => clearInterval(stop));
	checkCancelled(run);
	if (finished.state !== "SUCCEEDED")
		throw new Error(
			`the ${run.runner} training job failed: ${finished.error ?? finished.state}${finished.logs ? `\n${finished.logs.slice(-1500)}` : ""}`,
		);
	const text = outputText(job.id, "result.json");
	releaseOutputs(job.id);
	if (!text) throw new Error(`the ${run.runner} training job returned no result.json`);
	return JSON.parse(text) as SearchResult;
};

const execRun = async (
	run: ExperimentRun,
	trainerType: unknown,
	workerConfig: Record<string, unknown>,
) => {
	await tick();
	checkCancelled(run);
	run.status = "RUNNING";
	run.startedAt = new Date().toISOString();
	await save();
	const prepared = await prepare(trainerType, workerConfig, run);
	checkCancelled(run);
	const { settings, best } =
		run.runner === "local"
			? await searchModels(prepared, run.params, trainerType, async (progress) => {
					run.progress = progress;
					await tick();
					checkCancelled(run);
				})
			: await searchRemotely(run, prepared, trainerType);
	run.settings = settings;
	run.best = best;
};

const finish = (
	run: ExperimentRun,
	status: ExperimentStatus,
	error?: string,
) => {
	run.status = status;
	run.finishedAt = new Date().toISOString();
	run.error = error ?? null;
	if (status === "SUCCEEDED") run.progress = 1;
	cancelled.delete(run.rid);
	return save();
};

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

export const startExperiment = async (
	trainerType: unknown,
	workerConfig: Record<string, unknown>,
): Promise<ExperimentRun> => {
	await ready();
	const run: ExperimentRun = {
		rid: `ri.models.main.experiment.${crypto.randomUUID()}`,
		status: "QUEUED",
		trainerType: String(trainerType),
		runner: "local",
		modelRid: outputModelRidOf(workerConfig) ?? null,
		datasetRid: null,
		target: null,
		params: { grid: {}, folds: 1, seed: 42, validationFraction: 0.2 },
		progress: 0,
		queuedAt: new Date().toISOString(),
		startedAt: null,
		finishedAt: null,
		rows: 0,
		settings: [],
		best: null,
		error: null,
	};
	experiments.set(run.rid, run);
	const finished = [...experiments.values()].filter((item) => item.finishedAt);
	for (const old of finished.slice(0, Math.max(0, experiments.size - MAX_RUNS)))
		experiments.delete(old.rid);
	try {
		run.params = paramsOf(
			isRecord(workerConfig.customConfig) ? workerConfig.customConfig : {},
		);
	} catch (error) {
		await finish(run, "FAILED", messageOf(error));
		return run;
	}
	await save();
	const task = execRun(run, trainerType, workerConfig)
		.then(() => finish(run, "SUCCEEDED"))
		.catch((error: unknown) =>
			error instanceof CancelledError
				? finish(run, "CANCELLED", "the run was cancelled")
				: finish(run, "FAILED", messageOf(error)),
		)
		.then(() => undefined)
		.finally(() => tasks.delete(run.rid));
	tasks.set(run.rid, task);
	return run;
};

export const peekExperiment = (rid: string) => experiments.get(rid);

export const peekExperiments = () =>
	[...experiments.values()].sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));

export const labelExperiment = (
	rid: string,
	label: { modelRid?: string; branch?: string; name?: string },
) => {
	const run = experiments.get(rid);
	if (!run) return;
	Object.assign(run, label);
	void save();
};

export const getExperiment = async (rid: string) => {
	await ready();
	return experiments.get(rid);
};

export const listExperiments = async () => {
	await ready();
	return [...experiments.values()].sort((a, b) =>
		b.queuedAt.localeCompare(a.queuedAt),
	);
};

export const settleExperiment = async (rid: string) => {
	await tasks.get(rid);
	return experiments.get(rid);
};

export const cancelExperiment = async (rid: string) => {
	await ready();
	const run = experiments.get(rid);
	if (run && (run.status === "QUEUED" || run.status === "RUNNING"))
		cancelled.add(rid);
	return run;
};

export const runTraining = async (
	trainerType: unknown,
	workerConfig: Record<string, unknown>,
	onStart?: (experimentRid: string) => void,
): Promise<TrainingResult> => {
	const started = await startExperiment(trainerType, workerConfig);
	onStart?.(started.rid);
	const run = (await settleExperiment(started.rid)) ?? started;
	if (run.status !== "SUCCEEDED" || !run.best)
		throw new Error(run.error ?? `the run ended as ${run.status}`);
	return {
		runner: run.runner,
		trainerType: run.trainerType,
		rows: run.rows,
		model: run.best.model,
		experimentRid: run.rid,
		settings: run.settings,
	};
};
