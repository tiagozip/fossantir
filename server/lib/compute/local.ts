import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cancelTrainingJob, enqueueTrainingJob } from "../training-runner";
import { remoteDir } from "./http";
import type { ComputeProvider, ProviderStatus, RunnerResult, WireJob } from "./types";

const python = () => process.env.FOSSANTIR_CODE_PYTHON ?? "python3";

const localCommand = (command: string[]) => {
	const [head, ...rest] = command;
	if (head === "node") return [process.execPath, ...rest];
	if (head === "python" || head === "python3") return [python(), ...rest];
	return command;
};

const states = new Map<string, ProviderStatus & { queueId?: string }>();

const runLocal = async (job: WireJob, signal: AbortSignal) => {
	const dir = mkdtempSync(join(tmpdir(), "fossantir-compute-"));
	try {
		writeFileSync(
			join(dir, "job.json"),
			JSON.stringify({ ...job, command: localCommand(job.command) }),
		);
		const proc = Bun.spawn([python(), "-B", join(remoteDir, "runner.py"), join(dir, "job.json")], {
			stdin: "ignore",
			stdout: "ignore",
			stderr: "pipe",
			env: {
				PATH: process.env.PATH ?? "/usr/bin:/bin",
				LANG: "C.UTF-8",
				HOME: process.env.HOME ?? tmpdir(),
				FOSSANTIR_VENV_CACHE: process.env.FOSSANTIR_VENV_CACHE ?? join(tmpdir(), "fossantir-venvs"),
			},
		});
		const stop = () => proc.kill("SIGKILL");
		signal.addEventListener("abort", stop);
		const stderr = await new Response(proc.stderr).text();
		await proc.exited;
		signal.removeEventListener("abort", stop);
		if (signal.aborted) throw new Error("cancelled");
		if (proc.exitCode !== 0)
			throw new Error(`the local runner failed: ${stderr.trim().slice(-800)}`);
		return JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as RunnerResult;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

export const localProvider: ComputeProvider = {
	id: "local",
	name: "Local",
	description: "Run on the machine that runs fossantir, through the training queue.",
	credentials: [],
	gpus: [],
	hourlyUsd: () => 0,
	submit: async (job, jobId) => {
		const entry: ProviderStatus & { queueId?: string } = { state: "QUEUED" };
		states.set(jobId, entry);
		const queued = enqueueTrainingJob({
			executor: "local",
			label: `compute ${jobId}`,
			run: (signal) => {
				entry.state = "RUNNING";
				return runLocal(job, signal);
			},
		});
		entry.queueId = queued.job.id;
		queued.done.then((done) => {
			if (done.state === "CANCELLED") return Object.assign(entry, { state: "CANCELLED" });
			if (done.state === "FAILED")
				return Object.assign(entry, { state: "FAILED", error: done.error });
			const result = done.result as RunnerResult;
			Object.assign(entry, {
				state: result.exitCode === 0 ? "SUCCEEDED" : "FAILED",
				result,
				error: result.error ?? undefined,
			});
		});
		return jobId;
	},
	status: async (handle) => {
		const entry = states.get(handle);
		if (!entry) return { state: "FAILED", error: "the local job is gone, the server restarted" };
		if (entry.state !== "QUEUED" && entry.state !== "RUNNING") states.delete(handle);
		return { state: entry.state, result: entry.result, error: entry.error };
	},
	cancel: async (handle) => {
		const entry = states.get(handle);
		if (entry?.queueId) cancelTrainingJob(entry.queueId);
	},
};
