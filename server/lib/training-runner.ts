import { kvGet, kvWriter } from "../db";
import { persistentMap } from "./persistent-state";

export const trainingRunners = [
	{
		id: "local",
		name: "Local",
		description: "Train on the machine that runs fossantir.",
	},
	{
		id: "modal",
		name: "Modal",
		description: "Train on Modal serverless GPUs.",
	},
	{
		id: "beam",
		name: "Beam",
		description: "Train on Beam serverless GPUs.",
	},
] as const;

export type TrainingRunnerId = (typeof trainingRunners)[number]["id"];

export const isTrainingRunner = (value: unknown): value is TrainingRunnerId =>
	trainingRunners.some((runner) => runner.id === value);

const settings: { runner: TrainingRunnerId } = { runner: "local" };
let loading: Promise<void> | undefined;

const load = () => {
	loading ??= kvGet<Partial<typeof settings>>("training-runner", "state")
		.then((stored) => {
			if (isTrainingRunner(stored?.runner)) settings.runner = stored.runner;
		})
		.catch(() => {
			loading = undefined;
		});
	return loading;
};

const save = kvWriter("training-runner", "state", () => settings);

export const trainingRunner = async () => {
	await load();
	return settings.runner;
};

export const trainingRunnerSettings = async () => ({
	runner: await trainingRunner(),
	runners: trainingRunners,
});

export const setTrainingRunner = async (runner: TrainingRunnerId) => {
	await load();
	settings.runner = runner;
	await save();
	return trainingRunnerSettings();
};

export type TrainingJobState =
	| "QUEUED"
	| "RUNNING"
	| "SUCCEEDED"
	| "FAILED"
	| "CANCELLED";

export type TrainingJob = {
	id: string;
	label: string;
	executor: "local" | "subprocess";
	state: TrainingJobState;
	createdAt: string;
	startedAt?: string;
	finishedAt?: string;
	result?: unknown;
	error?: string;
};

export type TrainingJobSpec =
	| {
			executor: "local";
			label: string;
			run: (signal: AbortSignal) => Promise<unknown>;
	  }
	| {
			executor: "subprocess";
			label: string;
			command: string[];
			input?: unknown;
			timeoutMs: number;
			memoryLimitMb: number;
	  };

type Entry = {
	job: TrainingJob;
	spec: TrainingJobSpec;
	abort: AbortController;
	stop?: () => void;
	resolve: (job: TrainingJob) => void;
};

const archiveLimit = 200;
const memoryPollMs = 200;
const pending: Entry[] = [];
const live = new Map<string, Entry>();
let concurrency = 2;
let active = 0;

const openArchive = () =>
	persistentMap<string, TrainingJob>("training-runner", "jobs");
let archive: ReturnType<typeof openArchive> | undefined;
const archived = () => {
	archive ??= openArchive();
	return archive;
};

const finish = (
	entry: Entry,
	state: TrainingJobState,
	patch: Pick<TrainingJob, "result" | "error"> = {},
) => {
	if (entry.job.finishedAt) return;
	Object.assign(entry.job, patch, {
		state,
		finishedAt: new Date().toISOString(),
	});
	live.delete(entry.job.id);
	archived()
		.then(({ map, save }) => {
			map.set(entry.job.id, entry.job);
			const [oldest] = map.keys();
			if (map.size > archiveLimit && oldest) map.delete(oldest);
			return save();
		})
		.catch((error) => console.error("[training-runner] job archive failed", error))
		.finally(() => entry.resolve(entry.job));
};

const rssKb = async (pid: number) => {
	const ps = Bun.spawn(["ps", "-o", "rss=", "-p", String(pid)], {
		stdout: "pipe",
		stderr: "ignore",
	});
	const text = await new Response(ps.stdout).text();
	await ps.exited;
	return Number(text.trim()) || 0;
};

const watchMemory = (pid: number, limitKb: number, onExceed: () => void) => {
	let stopped = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const tick = async () => {
		const kb = await rssKb(pid);
		if (kb > limitKb) return onExceed();
		if (!stopped) timer = setTimeout(tick, memoryPollMs);
	};
	timer = setTimeout(tick, memoryPollMs);
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
};

const runSubprocess = async (
	spec: Extract<TrainingJobSpec, { executor: "subprocess" }>,
	entry: Entry,
) => {
	const proc = Bun.spawn(spec.command, {
		stdin: new Blob([JSON.stringify(spec.input ?? null)]),
		stdout: "pipe",
		stderr: "pipe",
	});
	let reason: string | undefined;
	const kill = (why: string) => {
		reason ??= why;
		proc.kill();
	};
	entry.stop = () => kill("cancelled");
	const timeout = setTimeout(
		() => kill(`timed out after ${spec.timeoutMs} ms`),
		spec.timeoutMs,
	);
	const stopWatch = watchMemory(proc.pid, spec.memoryLimitMb * 1024, () =>
		kill(`exceeded the ${spec.memoryLimitMb} MB memory cap`),
	);
	try {
		const [stdout, stderr, code] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		if (reason) throw new Error(reason);
		if (code !== 0) throw new Error(`exit code ${code}: ${stderr.trim().slice(-500)}`);
		try {
			return JSON.parse(stdout) as unknown;
		} catch {
			throw new Error("subprocess stdout is not valid JSON");
		}
	} finally {
		clearTimeout(timeout);
		stopWatch();
	}
};

const execute = (entry: Entry) => {
	const { spec } = entry;
	if (spec.executor === "local") return spec.run(entry.abort.signal);
	return runSubprocess(spec, entry);
};

const launch = (entry: Entry) => {
	active += 1;
	entry.job.state = "RUNNING";
	entry.job.startedAt = new Date().toISOString();
	Promise.resolve()
		.then(() => execute(entry))
		.then(
			(result) => finish(entry, "SUCCEEDED", { result }),
			(error: unknown) =>
				finish(entry, "FAILED", {
					error: error instanceof Error ? error.message : String(error),
				}),
		)
		.finally(() => {
			active -= 1;
			pump();
		});
};

const pump = () => {
	while (active < concurrency && pending.length > 0) {
		const entry = pending.shift();
		if (!entry) return;
		launch(entry);
	}
};

export const enqueueTrainingJob = (spec: TrainingJobSpec) => {
	const { promise, resolve } = Promise.withResolvers<TrainingJob>();
	const job: TrainingJob = {
		id: crypto.randomUUID(),
		label: spec.label,
		executor: spec.executor,
		state: "QUEUED",
		createdAt: new Date().toISOString(),
	};
	const entry: Entry = { job, spec, abort: new AbortController(), resolve };
	live.set(job.id, entry);
	pending.push(entry);
	pump();
	return { job: { ...job }, done: promise };
};

export const cancelTrainingJob = (id: string) => {
	const entry = live.get(id);
	if (!entry) return false;
	const index = pending.indexOf(entry);
	if (index >= 0) pending.splice(index, 1);
	entry.abort.abort();
	entry.stop?.();
	finish(entry, "CANCELLED");
	return true;
};

export const getTrainingJob = async (id: string) => {
	const entry = live.get(id);
	if (entry) return entry.job;
	const { map } = await archived();
	return map.get(id);
};

export const listTrainingJobs = async () => {
	const { map } = await archived();
	const jobs = [...map.values(), ...[...live.values()].map((entry) => entry.job)];
	return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

export const setTrainingConcurrency = (limit: number) => {
	if (!Number.isInteger(limit) || limit < 1) {
		throw new RangeError("training concurrency must be a positive integer");
	}
	concurrency = limit;
	pump();
};
