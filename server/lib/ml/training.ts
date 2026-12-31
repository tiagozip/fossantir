import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	artifactDatasetRid,
	collectDirectory,
	storeArtifact,
} from "./artifacts";
import { mlExecutor, runMlJob } from "./executor";
import { packagesFor, validPackage } from "./packages";
import { trainRemote, trainTarget } from "./remote";
import {
	type AdapterRef,
	isFramework,
	isTask,
	type MlFramework,
	type MlTask,
	type MlTrainingSpec,
	type ModelManifest,
	type TrainingData,
} from "./types";

export class MlSpecError extends Error {}

export const supportedTasks: Record<MlFramework, MlTask[]> = {
	sklearn: [
		"tabular-regression",
		"tabular-classification",
		"text-classification",
		"embeddings",
		"image-classification",
	],
	xgboost: ["tabular-regression", "tabular-classification"],
	lightgbm: ["tabular-regression", "tabular-classification"],
	pytorch: ["tabular-regression", "tabular-classification", "image-classification"],
	transformers: [
		"text-classification",
		"embeddings",
		"image-classification",
		"llm-finetune",
	],
	custom: [
		"tabular-regression",
		"tabular-classification",
		"text-classification",
		"embeddings",
		"image-classification",
		"llm-finetune",
	],
};

export const customAdapterAllowed = () =>
	process.env.FOSSANTIR_ML_CUSTOM_PYTHON === "1";

const MAX_ROWS = 50_000;
const MAX_SOURCE = 200_000;
const IDENTIFIER = /^[A-Za-z0-9_./:-]{1,120}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const optionalString = (record: Record<string, unknown>, key: string) => {
	const value = record[key];
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string" || !value)
		throw new MlSpecError(`${key} must be a non-empty string`);
	return value;
};

export const parseSpec = (
	raw: unknown,
	options: { upload?: boolean } = {},
): MlTrainingSpec => {
	if (!isRecord(raw)) throw new MlSpecError("the training spec must be an object");
	const { framework, task } = raw;
	if (!isFramework(framework))
		throw new MlSpecError(`framework must be one of sklearn, xgboost, lightgbm, pytorch, transformers, custom`);
	if (!isTask(task))
		throw new MlSpecError(
			"task must be one of tabular-regression, tabular-classification, text-classification, embeddings, image-classification, llm-finetune",
		);
	if (!supportedTasks[framework].includes(task))
		throw new MlSpecError(`the ${framework} framework does not support ${task}`);
	const spec: MlTrainingSpec = { framework, task };
	const estimator = optionalString(raw, "estimator");
	if (estimator !== undefined) {
		if (!IDENTIFIER.test(estimator))
			throw new MlSpecError("estimator has invalid characters");
		spec.estimator = estimator;
	}
	if (raw.params !== undefined) {
		if (!isRecord(raw.params)) throw new MlSpecError("params must be an object");
		spec.params = raw.params;
	}
	for (const key of [
		"target",
		"textColumn",
		"imageColumn",
		"messagesColumn",
		"promptColumn",
		"completionColumn",
	] as const) {
		const value = optionalString(raw, key);
		if (value !== undefined) spec[key] = value;
	}
	const baseModel = optionalString(raw, "baseModel");
	if (baseModel !== undefined) {
		if (!IDENTIFIER.test(baseModel))
			throw new MlSpecError("baseModel has invalid characters");
		spec.baseModel = baseModel;
	}
	if (raw.features !== undefined) {
		if (
			!Array.isArray(raw.features) ||
			raw.features.some((name) => typeof name !== "string" || !name)
		)
			throw new MlSpecError("features must be a list of column names");
		spec.features = raw.features as string[];
	}
	for (const key of ["seed", "imageSize"] as const) {
		const value = raw[key];
		if (value === undefined) continue;
		if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
			throw new MlSpecError(`${key} must be a non-negative integer`);
		spec[key] = value;
	}
	if (spec.imageSize !== undefined && (spec.imageSize < 4 || spec.imageSize > 224 || spec.imageSize % 4))
		throw new MlSpecError("imageSize must be a multiple of 4 between 4 and 224");
	if (raw.imageMode !== undefined) {
		if (raw.imageMode !== "L" && raw.imageMode !== "RGB")
			throw new MlSpecError("imageMode must be L or RGB");
		spec.imageMode = raw.imageMode;
	}
	if (raw.validationFraction !== undefined) {
		const fraction = raw.validationFraction;
		if (typeof fraction !== "number" || fraction <= 0 || fraction >= 1)
			throw new MlSpecError("validationFraction must be between 0 and 1");
		spec.validationFraction = fraction;
	}
	if (raw.gpu !== undefined) spec.gpu = raw.gpu === true;
	if (raw.servingGpu !== undefined) spec.servingGpu = raw.servingGpu === true;
	if (raw.packages !== undefined) {
		if (!Array.isArray(raw.packages) || !raw.packages.every(validPackage))
			throw new MlSpecError("packages must be a list of valid python package names");
		spec.packages = raw.packages as string[];
	}
	if (raw.adapterSource !== undefined) {
		if (typeof raw.adapterSource !== "string" || !raw.adapterSource.trim())
			throw new MlSpecError("adapterSource must be a non-empty string");
		if (raw.adapterSource.length > MAX_SOURCE)
			throw new MlSpecError("adapterSource is too large");
		spec.adapterSource = raw.adapterSource;
	}
	for (const key of ["inputs", "outputs"] as const) {
		const value = raw[key];
		if (value === undefined) continue;
		if (
			!Array.isArray(value) ||
			value.some((item) => !isRecord(item) || typeof item.name !== "string" || typeof item.type !== "string")
		)
			throw new MlSpecError(`${key} must be a list of {name, type}`);
		spec[key] = value as MlTrainingSpec["inputs"];
	}
	if (framework === "custom") {
		if (!customAdapterAllowed())
			throw new MlSpecError(
				"custom python adapters are disabled, set FOSSANTIR_ML_CUSTOM_PYTHON=1 on a host that sandboxes the executor",
			);
		if (!spec.adapterSource && !options.upload)
			throw new MlSpecError("a custom model needs adapterSource");
	}
	requireColumns(spec);
	return spec;
};

const requireColumns = (spec: MlTrainingSpec) => {
	const { task } = spec;
	if (spec.framework === "custom") return;
	if (
		(task === "tabular-regression" ||
			task === "tabular-classification" ||
			task === "text-classification" ||
			task === "image-classification") &&
		!spec.target
	)
		throw new MlSpecError(`${task} needs a target column`);
	if ((task === "text-classification" || task === "embeddings") && !spec.textColumn)
		throw new MlSpecError(`${task} needs a textColumn`);
	if (task === "image-classification" && !spec.imageColumn)
		throw new MlSpecError("image-classification needs an imageColumn");
	if (
		task === "llm-finetune" &&
		!spec.messagesColumn &&
		!spec.textColumn &&
		!(spec.promptColumn && spec.completionColumn)
	)
		throw new MlSpecError(
			"llm-finetune needs messagesColumn, textColumn, or promptColumn with completionColumn",
		);
};

export const referencedColumns = (spec: MlTrainingSpec) =>
	[
		spec.target,
		spec.textColumn,
		spec.imageColumn,
		spec.messagesColumn,
		spec.promptColumn,
		spec.completionColumn,
		...(spec.features ?? []),
	].filter((name): name is string => typeof name === "string");

export const checkData = (spec: MlTrainingSpec, data: TrainingData) => {
	if (!data.rows.length) throw new MlSpecError("the training data has no rows");
	if (data.rows.length > MAX_ROWS)
		throw new MlSpecError(`the local executor trains on at most ${MAX_ROWS} rows`);
	const missing = referencedColumns(spec).find((name) => !data.columns.includes(name));
	if (missing)
		throw new MlSpecError(
			`column "${missing}" is not in the data, available columns: ${data.columns.join(", ")}`,
		);
};

export type PythonTrainingResult = {
	ref: AdapterRef;
	manifest: ModelManifest;
	runner?: string;
	computeJobId?: string;
};

export const trainPython = async (
	spec: MlTrainingSpec,
	data: TrainingData,
	options: {
		name: string;
		datasetRid?: string;
		parentRid?: string | null;
		signal?: AbortSignal;
		timeoutMs?: number;
	},
): Promise<PythonTrainingResult> => {
	checkData(spec, data);
	const workdir = await mkdtemp(join(tmpdir(), "fossantir-ml-train-"));
	try {
		const outDir = join(workdir, "out");
		const specPath = join(workdir, "spec.json");
		const target = await trainTarget(spec);
		const timeoutMs = options.timeoutMs ?? 20 * 60_000;
		let runner = mlExecutor().id;
		let computeJobId: string | undefined;
		if (target === "local") {
			await writeFile(specPath, JSON.stringify({ ...spec, data, outDir }));
			await runMlJob<ModelManifest>({
				packages: packagesFor(spec),
				args: ["train", specPath],
				timeoutMs,
				gpu: spec.gpu,
				signal: options.signal,
			});
		} else {
			const remote = await trainRemote(
				spec,
				JSON.stringify({ ...spec, data, outDir: "out" }),
				target,
				outDir,
				{ signal: options.signal, timeoutS: Math.ceil(timeoutMs / 1000) },
			);
			runner = remote.provider;
			computeJobId = remote.computeJobId;
		}
		const manifest = JSON.parse(
			await readFile(join(outDir, "manifest.json"), "utf8"),
		) as ModelManifest;
		if (target === "local" && spec.gpu) manifest.extra = { ...manifest.extra, localGpuTraining: true };
		if (spec.packages) manifest.packages = spec.packages;
		if (spec.servingGpu) manifest.servingGpu = true;
		manifest.framework = spec.framework;
		manifest.task = spec.task;
		await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest));
		const entries = await collectDirectory(outDir);
		const datasetRid =
			options.datasetRid ??
			artifactDatasetRid(`${options.name} artifacts`, options.parentRid ?? null);
		const artifact = storeArtifact(datasetRid, entries);
		return {
			manifest,
			runner,
			computeJobId,
			ref: {
				framework: spec.framework,
				task: spec.task,
				artifact,
				manifest,
			},
		};
	} finally {
		await rm(workdir, { recursive: true, force: true });
	}
};

export const storeUploadedAdapter = (
	spec: MlTrainingSpec,
	entries: { path: string; bytes: Uint8Array }[],
	options: { name: string; datasetRid?: string; parentRid?: string | null },
): PythonTrainingResult => {
	const manifest: ModelManifest = {
		framework: spec.framework,
		task: spec.task,
		estimator: spec.estimator ?? "adapter",
		params: spec.params ?? {},
		target: spec.target ?? null,
		features: (spec.inputs ?? []).map((item) => ({ ...item })),
		labels: null,
		trainedRows: 0,
		metrics: {},
		libraries: {},
		files: entries.map((entry) => entry.path).sort(),
		schema: {
			inputs: spec.inputs ?? [],
			outputs: spec.outputs ?? [{ name: "prediction", type: "any" }],
		},
		entrypoint: "customfamily",
		packages: spec.packages,
		servingGpu: spec.servingGpu,
	};
	const datasetRid =
		options.datasetRid ??
		artifactDatasetRid(`${options.name} artifacts`, options.parentRid ?? null);
	const artifact = storeArtifact(datasetRid, [
		...entries,
		{ path: "manifest.json", bytes: new TextEncoder().encode(JSON.stringify(manifest)) },
	]);
	return {
		manifest,
		ref: { framework: spec.framework, task: spec.task, artifact, manifest },
	};
};
