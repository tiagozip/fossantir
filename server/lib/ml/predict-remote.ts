import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	outputText,
	releaseOutputs,
	removeBlob,
	type ProviderId,
	providerInfo,
	providerOf,
	runJob,
	signedUrl,
	stageBytes,
} from "../compute";
import { env } from "../compute/http";
import { trainingRunner } from "../training-runner";
import { artifactEntries } from "./artifacts";
import { MlExecutionError } from "./executor";
import { packagesFor, remoteCommand } from "./packages";
import type { AdapterRef, PredictOptions, PredictResult } from "./types";

const scriptDir = join(import.meta.dir, "py");

export const predictsRemotely = (ref: AdapterRef) =>
	ref.manifest.servingGpu === true;

export const predictProvider = async (): Promise<ProviderId> => {
	const runner = await trainingRunner();
	if (runner !== "local") return runner;
	const gpu = (["modal", "beam"] as const).find((id) => providerInfo(id).configured);
	if (!gpu)
		throw new MlExecutionError(
			"this model needs a gpu to predict and no gpu provider is configured",
		);
	return gpu;
};

const pyFiles = async () => {
	const files: Record<string, string> = {};
	for (const name of await readdir(scriptDir))
		if (name.endsWith(".py"))
			files[name === "runner.py" ? "mlrunner.py" : name] = await readFile(
				join(scriptDir, name),
				"utf8",
			);
	return files;
};

const inlineLimit = () =>
	Number(env("FOSSANTIR_COMPUTE_INLINE_BYTES") ?? 8 * 1024 * 1024);

export const predictRemote = async (
	ref: AdapterRef,
	rows: unknown[],
	options: PredictOptions | undefined,
): Promise<PredictResult> => {
	const provider = await predictProvider();
	const entries = artifactEntries(ref.artifact);
	const total = entries.reduce((sum, entry) => sum + entry.bytes.byteLength, 0);
	const files: Record<string, string | Uint8Array> = {
		...(await pyFiles()),
		"rows.json": JSON.stringify(rows),
		"options.json": JSON.stringify(options ?? {}),
	};
	const inputs: { path: string; url: string }[] = [];
	const staged: string[] = [];
	if (total > inlineLimit()) {
		if (!env("FOSSANTIR_PUBLIC_URL"))
			throw new MlExecutionError(
				"the model is larger than the inline limit, set FOSSANTIR_PUBLIC_URL so the remote job can download it",
			);
		for (const entry of entries) {
			const key = `ml-model-${crypto.randomUUID()}`;
			stageBytes(key, entry.bytes);
			staged.push(key);
			inputs.push({ path: `model/${entry.path}`, url: signedUrl(key, "GET") });
		}
	} else {
		for (const entry of entries) files[`model/${entry.path}`] = entry.bytes;
	}
	const run = "mlrunner.py predict model rows.json options.json result.json";
	const gpu = providerOf(provider).gpus[0];
	const job = await runJob(
		{
			label: `ml predict ${ref.framework} ${ref.task}`,
			workload: "batch-inference",
			runtime: "python",
			command: [
				"sh",
				"-c",
				remoteCommand(packagesFor(ref.manifest), run),
			],
			files,
			inputs,
			outputs: [{ path: "result.json" }],
			resources: {
				cpu: 2,
				memoryMb: 16384,
				timeoutS: 1800,
				...(gpu ? { gpu: { type: gpu, count: 1 } } : {}),
			},
		},
		provider,
	).finally(() => {
		for (const key of staged) removeBlob(key);
	});
	const text = outputText(job.id, "result.json");
	releaseOutputs(job.id);
	if (!text) throw new MlExecutionError("the remote prediction job returned no result");
	return JSON.parse(text) as PredictResult;
};
