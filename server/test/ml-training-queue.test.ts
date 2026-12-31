import { beforeEach, expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import {
	cancelTrainingJob,
	enqueueTrainingJob,
	getTrainingJob,
	setTrainingConcurrency,
	type TrainingJob,
} from "../lib/training-runner";

await migrate();

const sleepScript = (ms: number) => `await Bun.sleep(${ms});`;

const echoScript =
	"const input = JSON.parse(await Bun.stdin.text()); console.log(JSON.stringify({ sum: input.a + input.b }));";

const blocker = (label: string) =>
	enqueueTrainingJob({
		executor: "local",
		label,
		run: (signal) =>
			new Promise((_, reject) => {
				signal.addEventListener("abort", () => reject(new Error("aborted")));
			}),
	});

beforeEach(() => {
	setTrainingConcurrency(2);
});

test("local queue runs five jobs with a limit of two", async () => {
	let running = 0;
	let peak = 0;
	const jobs = Array.from({ length: 5 }, (_, index) =>
		enqueueTrainingJob({
			executor: "local",
			label: `local ${index}`,
			run: async () => {
				running += 1;
				peak = Math.max(peak, running);
				await Bun.sleep(40);
				running -= 1;
				return index;
			},
		}),
	);
	const finished = await Promise.all(jobs.map((job) => job.done));
	expect(finished.map((job) => job.state)).toEqual(Array(5).fill("SUCCEEDED"));
	expect(finished.map((job) => job.result)).toEqual([0, 1, 2, 3, 4]);
	expect(peak).toBeLessThanOrEqual(2);
	expect(peak).toBeGreaterThan(0);
	expect(finished[0]?.startedAt).toBeDefined();
	expect(finished[0]?.finishedAt).toBeDefined();
});

test("a queued job cancelled before it starts never runs", async () => {
	const first = blocker("blocker one");
	const second = blocker("blocker two");
	let ran = false;
	const queued = enqueueTrainingJob({
		executor: "local",
		label: "queued",
		run: async () => {
			ran = true;
			return null;
		},
	});
	expect((await getTrainingJob(queued.job.id))?.state).toBe("QUEUED");
	expect(cancelTrainingJob(queued.job.id)).toBe(true);
	const cancelled = await queued.done;
	expect(cancelled.state).toBe("CANCELLED");
	expect(ran).toBe(false);
	expect(cancelTrainingJob(first.job.id)).toBe(true);
	expect(cancelTrainingJob(second.job.id)).toBe(true);
	await Promise.all([first.done, second.done]);
});

test("cancelling an unknown or finished job returns false", async () => {
	expect(cancelTrainingJob(crypto.randomUUID())).toBe(false);
	const done = enqueueTrainingJob({
		executor: "local",
		label: "quick",
		run: async () => "ok",
	});
	await done.done;
	expect(cancelTrainingJob(done.job.id)).toBe(false);
});

test("subprocess job returns its JSON result from stdout", async () => {
	const { job, done } = enqueueTrainingJob({
		executor: "subprocess",
		label: "sum",
		command: [process.execPath, "-e", echoScript],
		input: { a: 2, b: 3 },
		timeoutMs: 15_000,
		memoryLimitMb: 2048,
	});
	expect(job.executor).toBe("subprocess");
	const finished = await done;
	expect(finished.state).toBe("SUCCEEDED");
	expect(finished.result).toEqual({ sum: 5 });
});

test("subprocess job is killed at its wall clock timeout", async () => {
	const started = Date.now();
	const { done } = enqueueTrainingJob({
		executor: "subprocess",
		label: "slow",
		command: [process.execPath, "-e", sleepScript(20_000)],
		timeoutMs: 400,
		memoryLimitMb: 2048,
	});
	const finished = await done;
	expect(finished.state).toBe("FAILED");
	expect(finished.error).toContain("timed out after 400 ms");
	expect(Date.now() - started).toBeLessThan(10_000);
});

test("subprocess job is killed when it exceeds its memory cap", async () => {
	const { done } = enqueueTrainingJob({
		executor: "subprocess",
		label: "hungry",
		command: [process.execPath, "-e", sleepScript(20_000)],
		timeoutMs: 15_000,
		memoryLimitMb: 1,
	});
	const finished = await done;
	expect(finished.state).toBe("FAILED");
	expect(finished.error).toContain("memory cap");
});

test("running subprocess job can be cancelled", async () => {
	const { job, done } = enqueueTrainingJob({
		executor: "subprocess",
		label: "cancel me",
		command: [process.execPath, "-e", sleepScript(20_000)],
		timeoutMs: 15_000,
		memoryLimitMb: 2048,
	});
	await Bun.sleep(150);
	expect((await getTrainingJob(job.id))?.state).toBe("RUNNING");
	expect(cancelTrainingJob(job.id)).toBe(true);
	const finished = await done;
	expect(finished.state).toBe("CANCELLED");
});

test("subprocess job with a non-zero exit fails with its stderr", async () => {
	const { done } = enqueueTrainingJob({
		executor: "subprocess",
		label: "broken",
		command: [process.execPath, "-e", "console.error('boom'); process.exit(3);"],
		timeoutMs: 15_000,
		memoryLimitMb: 2048,
	});
	const finished = await done;
	expect(finished.state).toBe("FAILED");
	expect(finished.error).toContain("exit code 3");
	expect(finished.error).toContain("boom");
});

test("failed local job records its error", async () => {
	const { done } = enqueueTrainingJob({
		executor: "local",
		label: "throws",
		run: async () => {
			throw new Error("out of data");
		},
	});
	const finished = await done;
	expect(finished.state).toBe("FAILED");
	expect(finished.error).toBe("out of data");
});

test("finished job records persist through kv", async () => {
	const { job, done } = enqueueTrainingJob({
		executor: "local",
		label: "persisted",
		run: async () => 42,
	});
	await done;
	const stored = await kvGet<{ entries: [string, TrainingJob][] }>(
		"training-runner",
		"jobs",
	);
	const record = stored?.entries.find(([id]) => id === job.id)?.[1];
	expect(record?.state).toBe("SUCCEEDED");
	expect(record?.result).toBe(42);
	expect((await getTrainingJob(job.id))?.label).toBe("persisted");
});
