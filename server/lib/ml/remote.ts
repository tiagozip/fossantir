import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	cancelJob,
	jobResult,
	type ProviderId,
	providerInfo,
	providerOf,
	outputPath,
	releaseOutputs,
	submitJob,
} from "../compute";
import { trainingRunner } from "../training-runner";
import { gpuPython, MlExecutionError } from "./executor";
import { packagesFor, remoteCommand } from "./packages";
import type { MlTrainingSpec } from "./types";

const scriptDir = join(import.meta.dir, "py");

export type TrainTarget = "local" | ProviderId;

export const trainTarget = async (spec: MlTrainingSpec): Promise<TrainTarget> => {
	const runner = await trainingRunner();
	if (runner !== "local") return runner;
	if (!spec.gpu || (gpuPython() && (spec.framework === "pytorch" || spec.framework === "transformers"))) return "local";
	const gpu = (["modal", "beam"] as const).find((id) => providerInfo(id).configured);
	if (!gpu)
		throw new MlExecutionError(
			"this spec needs a gpu and the training runner is local, switch the training runner to a gpu provider",
		);
	return gpu;
};

const commandFor = (spec: MlTrainingSpec) => {
	const run = "mlrunner.py train spec.json";
	return [
		"sh",
		"-c",
		`${remoteCommand(packagesFor(spec), run)} && tar -cf out.tar out`,
	];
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

export const trainRemote = async (
	spec: MlTrainingSpec,
	specJson: string,
	provider: ProviderId,
	outDir: string,
	options: { signal?: AbortSignal; timeoutS: number },
) => {
	const files = { ...(await pyFiles()), "spec.json": specJson };
	const gpu = spec.gpu ? providerOf(provider).gpus[0] : undefined;
	const { job, done } = await submitJob(
		{
			label: `ml train ${spec.framework} ${spec.task}`,
			workload: "training",
			runtime: "python",
			command: commandFor(spec),
			files,
			outputs: [{ path: "out.tar" }],
			resources: {
				cpu: 2,
				memoryMb: spec.gpu ? 16384 : 8192,
				timeoutS: options.timeoutS,
				...(gpu ? { gpu: { type: gpu, count: 1 } } : {}),
			},
		},
		provider,
	);
	const abort = () => {
		cancelJob(job.id).catch(() => undefined);
	};
	options.signal?.addEventListener("abort", abort);
	try {
		const finished = await done;
		if (options.signal?.aborted) throw new MlExecutionError("cancelled");
		if (finished.state !== "SUCCEEDED")
			throw new MlExecutionError(
				`the ${provider} job failed: ${finished.error ?? "no reason"}${finished.logs ? `\n${finished.logs.slice(-600)}` : ""}`,
			);
		const output = jobResult(finished.id)?.outputs["out.tar"];
		const staged = outputPath(finished.id, "out.tar");
		const bytes = output?.base64
			? new Uint8Array(Buffer.from(output.base64, "base64"))
			: staged
				? new Uint8Array(await readFile(staged))
				: undefined;
		releaseOutputs(finished.id);
		if (!bytes) throw new MlExecutionError("the remote job returned no model files");
		const scratch = await mkdtemp(join(tmpdir(), "fossantir-ml-tar-"));
		try {
			const archive = join(scratch, "out.tar");
			await writeFile(archive, bytes);
			const proc = Bun.spawn(["tar", "-xf", archive, "-C", join(outDir, "..")], {
				stderr: "pipe",
			});
			const [stderr, code] = await Promise.all([
				new Response(proc.stderr).text(),
				proc.exited,
			]);
			if (code !== 0)
				throw new MlExecutionError(`could not unpack the model files: ${stderr.trim()}`);
		} finally {
			await rm(scratch, { recursive: true, force: true });
		}
		return { computeJobId: finished.id, provider };
	} finally {
		options.signal?.removeEventListener("abort", abort);
	}
};
