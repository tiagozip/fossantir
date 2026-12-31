import { join } from "node:path";

export type MlJob = {
	packages: string[];
	args: string[];
	timeoutMs: number;
	gpu?: boolean;
	signal?: AbortSignal;
};

export type MlJobResult = { exitCode: number; stdout: string; stderr: string };

export type MlExecutor = {
	id: string;
	run: (job: MlJob) => Promise<MlJobResult>;
};

export class MlExecutionError extends Error {}

const scriptDir = join(import.meta.dir, "py");
export const runnerPath = join(scriptDir, "runner.py");
export const gpuPython = () => process.env.FOSSANTIR_ML_GPU_PYTHON;

const MAX_CONCURRENT = Number(process.env.FOSSANTIR_ML_CONCURRENCY ?? 2);
const waiting: (() => void)[] = [];
let active = 0;

const acquire = async () => {
	if (active < MAX_CONCURRENT) {
		active += 1;
		return;
	}
	await new Promise<void>((resolve) => waiting.push(resolve));
};

const release = () => {
	const next = waiting.shift();
	if (next) return next();
	active -= 1;
};

export const localPythonExecutor: MlExecutor = {
	id: "local-python",
	run: async (job) => {
		const gpu = job.gpu ? gpuPython() : undefined;
		const uv = gpu ? undefined : Bun.which("uv");
		if (job.gpu && !gpu)
			throw new MlExecutionError("set FOSSANTIR_ML_GPU_PYTHON or register a gpu compute provider");
		if (!gpu && !uv) throw new MlExecutionError("uv is not installed on this host");
		const command = [
			...(gpu ? [gpu, "-B"] : [uv as string, "run", "-q", ...job.packages.flatMap((name) => ["--with", name]), "python"]),
			runnerPath,
			...job.args,
		];
		await acquire();
		try {
			if (job.signal?.aborted) throw new MlExecutionError("cancelled");
			const proc = Bun.spawn(command, {
				stdout: "pipe",
				stderr: "pipe",
				env: {
					...process.env,
					PYTHONUNBUFFERED: "1",
					TOKENIZERS_PARALLELISM: "false",
				},
			});
			let reason: string | undefined;
			const stop = (why: string) => {
				reason ??= why;
				proc.kill();
			};
			const timer = setTimeout(
				() => stop(`timed out after ${job.timeoutMs} ms`),
				job.timeoutMs,
			);
			const onAbort = () => stop("cancelled");
			job.signal?.addEventListener("abort", onAbort);
			try {
				const [stdout, stderr, exitCode] = await Promise.all([
					new Response(proc.stdout).text(),
					new Response(proc.stderr).text(),
					proc.exited,
				]);
				if (reason) throw new MlExecutionError(reason);
				return { exitCode, stdout, stderr };
			} finally {
				clearTimeout(timer);
				job.signal?.removeEventListener("abort", onAbort);
			}
		} finally {
			release();
		}
	},
};

let current: MlExecutor = localPythonExecutor;

export const mlExecutor = () => current;

export const setMlExecutor = (executor: MlExecutor) => {
	current = executor;
};

export const runMlJob = async <T>(job: MlJob): Promise<T> => {
	if (job.signal?.aborted) throw new MlExecutionError("cancelled");
	const result = await mlExecutor().run(job);
	if (result.exitCode !== 0) {
		const marked = result.stderr.match(/@@error@@(.*)/)?.[1];
		throw new MlExecutionError(
			marked ?? `python exited with ${result.exitCode}: ${result.stderr.trim().slice(-400)}`,
		);
	}
	const payload = result.stdout.split("@@result@@").at(-1);
	if (!payload || payload === result.stdout)
		throw new MlExecutionError("the python runner returned no result");
	return JSON.parse(payload) as T;
};
