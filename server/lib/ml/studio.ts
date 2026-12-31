import { execute } from "../../query/executor";
import { limit, scan } from "../../query/plan";
import { inputDatasetOf, ROW_LIMIT } from "../model-studio-runner";
import type { PythonTrainerSpec } from "./trainers";
import { MlSpecError, parseSpec, trainPython } from "./training";
import type { MlTrainingSpec, TrainingData } from "./types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const customKeys = [
	"estimator",
	"params",
	"baseModel",
	"seed",
	"validationFraction",
	"imageSize",
	"imageMode",
	"gpu",
	"servingGpu",
	"features",
] as const;

export const specFromWorkerConfig = (
	trainer: PythonTrainerSpec,
	workerConfig: Record<string, unknown>,
	resources?: Record<string, unknown>,
): { spec: MlTrainingSpec; datasetRid: string; ignore: string[] } => {
	const input = inputDatasetOf(workerConfig);
	if (!input) throw new MlSpecError("the config version has no dataset input");
	const mapping = input.columnMapping;
	const custom = isRecord(workerConfig.customConfig)
		? workerConfig.customConfig
		: {};
	const raw: Record<string, unknown> = {
		framework: trainer.framework,
		task: trainer.task,
		...(trainer.estimator ? { estimator: trainer.estimator } : {}),
		...(trainer.baseModel ? { baseModel: trainer.baseModel } : {}),
	};
	for (const key of customKeys)
		if (custom[key] !== undefined) raw[key] = custom[key];
	const pick = (key: string) => mapping[key]?.[0];
	raw.target ??= pick("target_column");
	raw.textColumn ??= pick("text_column");
	raw.imageColumn ??= pick("image_column");
	raw.messagesColumn ??= pick("messages");
	raw.promptColumn ??= pick("prompt_column");
	raw.completionColumn ??= pick("completion_column");
	const selected = mapping.feature_columns?.length
		? mapping.feature_columns
		: input.selectColumns;
	if (!raw.features && selected.length) raw.features = selected;
	if (resources?.gpu) raw.gpu = true;
	return {
		spec: parseSpec(raw),
		datasetRid: input.rid,
		ignore: input.ignoreColumns,
	};
};

export const readTrainingData = async (
	datasetRid: string,
): Promise<TrainingData> => {
	const result = await execute(limit(scan(datasetRid), ROW_LIMIT)).catch(
		(error: unknown) => {
			throw new Error(
				`the input dataset ${datasetRid} could not be read: ${error instanceof Error ? error.message : String(error)}`,
			);
		},
	);
	return {
		columns: result.columns.map((column) => column.name),
		rows: result.rows as unknown[][],
	};
};

export const trainFromWorkerConfig = async (
	trainer: PythonTrainerSpec,
	workerConfig: Record<string, unknown>,
	options: {
		name: string;
		datasetRid?: string;
		resources?: Record<string, unknown>;
		signal?: AbortSignal;
	},
) => {
	const { spec, datasetRid, ignore } = specFromWorkerConfig(
		trainer,
		workerConfig,
		options.resources,
	);
	const data = await readTrainingData(datasetRid);
	if (
		!spec.features &&
		ignore.length &&
		(spec.task === "tabular-regression" || spec.task === "tabular-classification")
	)
		spec.features = data.columns.filter(
			(name) => name !== spec.target && !ignore.includes(name),
		);
	const result = await trainPython(spec, data, {
		name: options.name,
		datasetRid: options.datasetRid,
		signal: options.signal,
	});
	return { ...result, rows: data.rows.length, datasetRid };
};
