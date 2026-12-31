import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { predict as predictBuiltin, type TrainedModel } from "../model-training";
import { materialize } from "./artifacts";
import { localPythonExecutor, mlExecutor, runMlJob } from "./executor";
import { predictRemote, predictsRemotely } from "./predict-remote";
import { workerPredict } from "./workers";
import { packagesFor } from "./packages";
import type {
	AdapterRef,
	ModelSchema,
	PredictOptions,
	PredictResult,
} from "./types";

export interface ModelAdapter<Loaded> {
	id: string;
	load: (source: ModelSource) => Promise<Loaded>;
	predict: (
		loaded: Loaded,
		rows: Record<string, unknown>[],
		options?: PredictOptions,
	) => Promise<PredictResult>;
	schema: (loaded: Loaded) => ModelSchema;
	metadata: (loaded: Loaded) => Record<string, unknown>;
}

export type ModelSource = {
	artifact?: TrainedModel;
	adapter?: AdapterRef;
};

export type BoundModel = {
	adapterId: string;
	schema: ModelSchema;
	metadata: Record<string, unknown>;
	predict: (
		rows: Record<string, unknown>[],
		options?: PredictOptions,
	) => Promise<PredictResult>;
};

const cacheRoot = join(tmpdir(), "fossantir-ml");
const materialized = new Map<string, Promise<string>>();

const modelDirectory = (ref: AdapterRef) => {
	const key = ref.artifact.transactionRid;
	let pending = materialized.get(key);
	if (!pending) {
		const directory = join(cacheRoot, key.split(".").at(-1) ?? key);
		pending = (async () => {
			if (!existsSync(join(directory, "manifest.json"))) {
				await mkdir(directory, { recursive: true });
				await materialize(ref.artifact, directory);
			}
			return directory;
		})();
		pending.catch(() => materialized.delete(key));
		materialized.set(key, pending);
	}
	return pending;
};

const predictTimeoutMs = Number(process.env.FOSSANTIR_ML_PREDICT_TIMEOUT_MS ?? 15 * 60_000);

type PythonLoaded = { ref: AdapterRef; directory: string };

export const pythonAdapter: ModelAdapter<PythonLoaded> = {
	id: "python",
	load: async (source) => {
		if (!source.adapter) throw new Error("the model version has no adapter artifact");
		return { ref: source.adapter, directory: await modelDirectory(source.adapter) };
	},
	predict: async (loaded, rows, options) => {
		const scratch = await mkdtemp(join(tmpdir(), "fossantir-ml-predict-"));
		try {
			const rowsPath = join(scratch, "rows.json");
			const optionsPath = join(scratch, "options.json");
			await writeFile(rowsPath, JSON.stringify(rows));
			await writeFile(optionsPath, JSON.stringify(options ?? {}));
			if (predictsRemotely(loaded.ref))
				return await predictRemote(loaded.ref, rows, options);
			if (mlExecutor().id === localPythonExecutor.id)
				return await workerPredict(
					loaded.ref.artifact.transactionRid,
					loaded.directory,
					packagesFor(loaded.ref.manifest),
					rows,
					options,
					predictTimeoutMs,
					loaded.ref.manifest.extra?.localGpuTraining === true,
				);
			return await runMlJob<PredictResult>({
				packages: packagesFor(loaded.ref.manifest),
				args: ["predict", loaded.directory, rowsPath, optionsPath],
				timeoutMs: predictTimeoutMs,
			});
		} finally {
			await rm(scratch, { recursive: true, force: true });
		}
	},
	schema: (loaded) => loaded.ref.manifest.schema,
	metadata: (loaded) => ({
		framework: loaded.ref.framework,
		task: loaded.ref.task,
		estimator: loaded.ref.manifest.estimator,
		params: loaded.ref.manifest.params,
		target: loaded.ref.manifest.target,
		labels: loaded.ref.manifest.labels,
		trainedRows: loaded.ref.manifest.trainedRows,
		metrics: loaded.ref.manifest.metrics,
		libraries: loaded.ref.manifest.libraries,
		servingGpu: loaded.ref.manifest.servingGpu === true,
		device: loaded.ref.manifest.device ?? null,
		files: loaded.ref.manifest.files,
		artifact: loaded.ref.artifact,
		...(loaded.ref.manifest.extra ?? {}),
	}),
};

export const builtinAdapter: ModelAdapter<TrainedModel> = {
	id: "builtin",
	load: async (source) => {
		if (!source.artifact) throw new Error("the model version has no builtin artifact");
		return source.artifact;
	},
	predict: async (model, rows) => ({
		predictions: rows.map((row) => predictBuiltin(model, row)),
	}),
	schema: (model) => ({
		inputs: model.features.map((name) => ({
			name,
			type: "double",
			required: false,
		})),
		outputs: [
			{
				name: model.task === "clustering" ? "cluster" : "prediction",
				type: model.task === "classification" ? "string" : "double",
			},
		],
	}),
	metadata: (model) => ({
		framework: "builtin",
		kind: model.kind,
		task: model.task,
		target: "target" in model ? model.target : null,
		metrics: model.metrics,
		trainedRows: model.rows,
	}),
};

const registry = new Map<string, ModelAdapter<never>>();

export const registerAdapter = <Loaded>(adapter: ModelAdapter<Loaded>) => {
	registry.set(adapter.id, adapter as unknown as ModelAdapter<never>);
};

registerAdapter(pythonAdapter);
registerAdapter(builtinAdapter);

export const adapterIds = () => [...registry.keys()];

export const adapterIdOf = (source: ModelSource) =>
	source.adapter ? "python" : "builtin";

export const bindModel = async (source: ModelSource): Promise<BoundModel> => {
	const id = adapterIdOf(source);
	const adapter = registry.get(id) as unknown as ModelAdapter<unknown> | undefined;
	if (!adapter) throw new Error(`no model adapter is registered as ${id}`);
	const loaded = await adapter.load(source);
	return {
		adapterId: id,
		schema: adapter.schema(loaded),
		metadata: adapter.metadata(loaded),
		predict: (rows, options) => adapter.predict(loaded, rows, options),
	};
};
