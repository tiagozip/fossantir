import { gpuPython, MlExecutionError, runnerPath } from "./executor";
import type { PredictOptions, PredictResult } from "./types";

type Pending = {
	resolve: (value: PredictResult) => void;
	reject: (error: Error) => void;
};

type Worker = {
	key: string;
	proc: ReturnType<typeof Bun.spawn>;
	queue: Promise<unknown>;
	pending: Pending | undefined;
	lastUsed: number;
	timer: ReturnType<typeof setTimeout> | undefined;
	stopMemory: () => void;
	dead: boolean;
	ready: Promise<void>;
};

const config = () => ({
	maxWorkers: Number(process.env.FOSSANTIR_ML_WORKERS ?? 4),
	idleMs: Number(process.env.FOSSANTIR_ML_WORKER_IDLE_MS ?? 120_000),
	memoryMb: Number(process.env.FOSSANTIR_ML_WORKER_MEMORY_MB ?? 4096),
	startMs: Number(process.env.FOSSANTIR_ML_WORKER_START_MS ?? 300_000),
});

const workers = new Map<string, Worker>();
const starting = new Map<string, Promise<Worker>>();

const rssKb = async (pid: number) => {
	const ps = Bun.spawn(["ps", "-o", "rss=", "-p", String(pid)], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const text = await new Response(ps.stdout).text();
	await ps.exited;
	return Number(text.trim()) || 0;
};

const retire = (worker: Worker, reason: string) => {
	if (worker.dead) return;
	worker.dead = true;
	clearTimeout(worker.timer);
	worker.stopMemory();
	if (workers.get(worker.key) === worker) workers.delete(worker.key);
	worker.proc.kill();
	worker.pending?.reject(new MlExecutionError(reason));
	worker.pending = undefined;
};

const touch = (worker: Worker) => {
	worker.lastUsed = Date.now();
	clearTimeout(worker.timer);
	worker.timer = setTimeout(
		() => retire(worker, "the predict worker was idle"),
		config().idleMs,
	);
	worker.timer.unref?.();
};

const watchMemory = (worker: Worker) => {
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const tick = async () => {
		const kb = await rssKb(worker.proc.pid).catch(() => 0);
		if (kb > config().memoryMb * 1024)
			return retire(
				worker,
				`the predict worker exceeded its ${config().memoryMb} MB memory cap`,
			);
		if (!stopped && !worker.dead) timer = setTimeout(tick, 1000);
	};
	timer = setTimeout(tick, 1000);
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
};

const readLines = async (
	worker: Worker,
	onLine: (line: string) => void,
	onReady: () => void,
) => {
	const decoder = new TextDecoder();
	let buffer = "";
	const stdout = worker.proc.stdout as ReadableStream<Uint8Array>;
	for await (const chunk of stdout) {
		buffer += decoder.decode(chunk, { stream: true });
		let newline = buffer.indexOf("\n");
		while (newline >= 0) {
			const line = buffer.slice(0, newline);
			buffer = buffer.slice(newline + 1);
			if (line === "@@ready@@") onReady();
			else onLine(line);
			newline = buffer.indexOf("\n");
		}
	}
};

const evict = () => {
	const { maxWorkers } = config();
	while (workers.size >= maxWorkers) {
		const [oldest] = [...workers.values()].sort(
			(a, b) => a.lastUsed - b.lastUsed,
		);
		if (!oldest) return;
		retire(oldest, "the predict worker was evicted for a newer model");
	}
};

const spawnWorker = async (
	key: string,
	directory: string,
	packages: string[],
	bin: string,
	direct: boolean,
) => {
	evict();
	const proc = Bun.spawn(
		[
			...(direct ? [bin, "-B"] : [bin, "run", "-q", ...packages.flatMap((name) => ["--with", name]), "python"]),
			runnerPath,
			"serve",
			directory,
		],
		{
			stdin: "pipe",
			stdout: "pipe",
			stderr: "pipe",
			env: {
				...process.env,
				PYTHONUNBUFFERED: "1",
				TOKENIZERS_PARALLELISM: "false",
			},
		},
	);
	let markReady = () => {};
	const ready = new Promise<void>((resolve) => {
		markReady = resolve;
	});
	const worker: Worker = {
		key,
		proc,
		queue: Promise.resolve(),
		pending: undefined,
		lastUsed: Date.now(),
		timer: undefined,
		stopMemory: () => {},
		dead: false,
		ready,
	};
	worker.stopMemory = watchMemory(worker);
	workers.set(key, worker);
	readLines(
		worker,
		(line) => {
			const pending = worker.pending;
			if (!pending) return;
			if (line.startsWith("@@result@@")) {
				worker.pending = undefined;
				pending.resolve(JSON.parse(line.slice(10)) as PredictResult);
			} else if (line.startsWith("@@error@@")) {
				worker.pending = undefined;
				pending.reject(new MlExecutionError(JSON.parse(line.slice(9)) as string));
			}
		},
		markReady,
	).catch(() => undefined);
	proc.exited.then(() => {
		retire(worker, "the predict worker exited");
	});
	const stderr = new Response(proc.stderr as ReadableStream<Uint8Array>)
		.text()
		.catch(() => "");
	const failed = proc.exited.then(async (code) => {
		throw new MlExecutionError(
			`the predict worker exited with ${code}: ${(await stderr).trim().slice(-400)}`,
		);
	});
	failed.catch(() => undefined);
	await Promise.race([
		ready,
		failed,
		Bun.sleep(config().startMs).then(() => {
			retire(worker, "the predict worker did not start in time");
			throw new MlExecutionError("the predict worker did not start in time");
		}),
	]);
	touch(worker);
	return worker;
};

const workerFor = (
	key: string,
	directory: string,
	packages: string[],
	bin: string,
	direct: boolean,
) => {
	const live = workers.get(key);
	if (live && !live.dead) return Promise.resolve(live);
	const inflight = starting.get(key);
	if (inflight) return inflight;
	const created = spawnWorker(key, directory, packages, bin, direct).finally(() =>
		starting.delete(key),
	);
	starting.set(key, created);
	return created;
};

export const workerPredict = async (
	key: string,
	directory: string,
	packages: string[],
	rows: unknown[],
	options: PredictOptions | undefined,
	timeoutMs: number,
	localGpuArtifact = false,
): Promise<PredictResult> => {
	const gpu = localGpuArtifact ? gpuPython() : undefined;
	const uv = gpu ? undefined : Bun.which("uv");
	if (!gpu && !uv) throw new MlExecutionError("uv is not installed on this host");
	const attempt = async () => {
		const worker = await workerFor(key, directory, packages, (gpu ?? uv) as string, Boolean(gpu));
		const run = worker.queue.then(
			() =>
				new Promise<PredictResult>((resolve, reject) => {
					if (worker.dead)
						return reject(new MlExecutionError("the predict worker is gone"));
					worker.pending = { resolve, reject };
					const timer = setTimeout(
						() => retire(worker, `the prediction timed out after ${timeoutMs} ms`),
						timeoutMs,
					);
					const settle = () => clearTimeout(timer);
					worker.pending.resolve = (value) => {
						settle();
						resolve(value);
					};
					worker.pending.reject = (error) => {
						settle();
						reject(error);
					};
					const stdin = worker.proc.stdin as {
						write: (data: string) => unknown;
						flush: () => unknown;
					};
					stdin.write(`${JSON.stringify({ rows, options: options ?? {} })}\n`);
					stdin.flush();
				}),
		);
		worker.queue = run.catch(() => undefined);
		try {
			return await run;
		} finally {
			if (!worker.dead) touch(worker);
		}
	};
	try {
		return await attempt();
	} catch (error) {
		if (
			error instanceof MlExecutionError &&
			/predict worker (is gone|exited|was idle|was evicted)/.test(error.message)
		)
			return attempt();
		throw error;
	}
};

export const stopWorkers = () => {
	for (const worker of [...workers.values()]) retire(worker, "workers stopped");
};

process.on("exit", stopWorkers);

export const workerCount = () => workers.size;
