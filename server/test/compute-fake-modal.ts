import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { remoteDir, setComputeFetch } from "../lib/compute/http";
import type { RunnerResult, WireJob } from "../lib/compute/types";

const BASE = "https://fake-modal.test";
const envKeys = ["FOSSANTIR_MODAL_URL", "FOSSANTIR_MODAL_TOKEN_ID", "FOSSANTIR_MODAL_TOKEN_SECRET"] as const;

const runOnHost = async (job: WireJob): Promise<RunnerResult> => {
	const dir = mkdtempSync(join(tmpdir(), "fossantir-fake-modal-"));
	try {
		await Bun.write(join(dir, "job.json"), JSON.stringify(job));
		const proc = Bun.spawn(["python3", join(remoteDir, "runner.py"), join(dir, "job.json")], { stdout: "pipe", stderr: "pipe" });
		const [, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
		if (code !== 0) return { exitCode: code, error: `runner crashed: ${stderr.slice(-500)}`, stdout: "", stderr, outputs: {}, seconds: 0 };
		return (await Bun.file(join(dir, "result.json")).json()) as RunnerResult;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

export const fakeModal = () => {
	const jobs = new Map<string, { job: WireJob; result?: RunnerResult; cancelled?: boolean }>();
	const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
	process.env.FOSSANTIR_MODAL_URL = BASE;
	process.env.FOSSANTIR_MODAL_TOKEN_ID = "fake-id";
	process.env.FOSSANTIR_MODAL_TOKEN_SECRET = "fake-secret";
	const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	setComputeFetch(async (input, init) => {
		if (!input.startsWith(BASE)) return fetch(input, init);
		const headers = new Headers(init?.headers);
		if (headers.get("Modal-Key") !== "fake-id" || headers.get("Modal-Secret") !== "fake-secret") return reply({ error: "unauthorized" }, 401);
		const path = new URL(input).pathname;
		const method = init?.method ?? "GET";
		if (method === "POST" && path === "/jobs") {
			const id = `fc-${crypto.randomUUID()}`;
			const job = JSON.parse(String(init?.body)) as WireJob;
			const entry: { job: WireJob; result?: RunnerResult; cancelled?: boolean } = { job };
			jobs.set(id, entry);
			runOnHost(job).then((result) => {
				entry.result = result;
			});
			return reply({ id });
		}
		const match = path.match(/^\/jobs\/([^/]+)(\/cancel)?$/);
		const entry = match && jobs.get(decodeURIComponent(match[1]));
		if (!entry) return reply({ error: "not found" }, 404);
		if (match[2]) {
			entry.cancelled = true;
			return reply({});
		}
		if (entry.cancelled) return reply({ state: "CANCELLED" });
		if (!entry.result) return reply({ state: "RUNNING" }, 202);
		return reply({ state: entry.result.exitCode === 0 ? "SUCCEEDED" : "FAILED", result: entry.result });
	});
	return {
		jobs,
		restore: () => {
			setComputeFetch();
			for (const key of envKeys) {
				if (saved[key] === undefined) delete process.env[key];
				else process.env[key] = saved[key];
			}
		},
	};
};
