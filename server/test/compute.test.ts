import { afterEach, expect, test } from "bun:test";
import { migrate } from "../db";
import {
	outputText,
	runJob,
	settleJob,
	signedUrl,
	submitJob,
	verifyToken,
} from "../lib/compute";
import { setComputeFetch } from "../lib/compute/http";
import service from "../services/compute";

await migrate();
process.env.FOSSANTIR_COMPUTE_POLL_MS = "5";

const call = async (path: string, method: string, data?: unknown, raw?: BodyInit) => {
	const url = new URL(`http://localhost:6620${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method, body: raw }),
		body: async () => data,
	});
	if (!response) throw new Error(`no response for ${path}`);
	return response;
};

const envKeys = [
	"FOSSANTIR_MODAL_URL",
	"FOSSANTIR_MODAL_TOKEN_ID",
	"FOSSANTIR_MODAL_TOKEN_SECRET",
	"FOSSANTIR_BEAM_TOKEN",
	"FOSSANTIR_PUBLIC_URL",
];

afterEach(() => {
	setComputeFetch();
	for (const key of envKeys) delete process.env[key];
});

test("local provider runs a python job with inline files and returns outputs", async () => {
	const job = await runJob(
		{
			label: "double",
			workload: "transforms",
			runtime: "python",
			command: ["python3", "main.py"],
			files: {
				"main.py": "import json\nn=json.load(open('in.json'))['n']\nprint('working')\nopen('out/answer.txt','w').write(str(n*2))\n",
				"in.json": JSON.stringify({ n: 21 }),
				"out/.keep": "",
			},
			outputs: [{ path: "out/answer.txt" }],
		},
		"local",
	);
	expect(job.state).toBe("SUCCEEDED");
	expect(job.exitCode).toBe(0);
	expect(job.logs).toContain("working");
	expect(job.estimatedCostUsd).toBe(0);
	expect(outputText(job.id, "out/answer.txt")).toBe("42");
	const fetched = (await (await call(`/compute/api/jobs/${job.id}`, "GET")).json()) as {
		state: string;
		outputs: string[];
	};
	expect(fetched.state).toBe("SUCCEEDED");
	expect(fetched.outputs).toEqual(["out/answer.txt"]);
	const logs = (await (await call(`/compute/api/jobs/${job.id}/logs`, "GET")).json()) as {
		stdout: string;
	};
	expect(logs.stdout).toContain("working");
});

test("local provider runs node scripts and reports a failing exit code", async () => {
	const ok = await runJob(
		{
			label: "node",
			workload: "training",
			runtime: "node",
			command: ["node", "main.mjs"],
			files: { "main.mjs": "import { writeFileSync } from 'node:fs'; writeFileSync('r.json', JSON.stringify({ sum: 1 + 2 }));" },
			outputs: [{ path: "r.json" }],
		},
		"local",
	);
	expect(JSON.parse(outputText(ok.id, "r.json") ?? "{}")).toEqual({ sum: 3 });
	await expect(
		runJob(
			{
				label: "boom",
				workload: "transforms",
				runtime: "python",
				command: ["python3", "-c", "import sys; print('bad input', file=sys.stderr); sys.exit(3)"],
			},
			"local",
		),
	).rejects.toThrow(/exit code 3[\s\S]*bad input/);
});

test("a running job can be cancelled through the api", async () => {
	const { job } = await submitJob(
		{
			label: "sleepy",
			workload: "transforms",
			runtime: "python",
			command: ["python3", "-c", "import time; time.sleep(30)"],
		},
		"local",
	);
	await Bun.sleep(150);
	const cancelled = (await (await call(`/compute/api/jobs/${job.id}/cancel`, "POST")).json()) as {
		state: string;
	};
	expect(cancelled.state).toBe("CANCELLED");
	const settled = await settleJob(job.id);
	expect(settled?.state ?? "CANCELLED").toBe("CANCELLED");
});

test("settings pick a provider per workload and list credential refs", async () => {
	const before = (await (await call("/compute/api/settings", "GET")).json()) as {
		workloads: Record<string, string>;
		providers: { id: string; configured: boolean; credentials: { ref: string }[] }[];
	};
	expect(Object.keys(before.workloads).sort()).toEqual([
		"batch-inference",
		"live-serving",
		"training",
		"transforms",
	]);
	expect(before.providers.map((p) => p.id)).toEqual(["local", "modal", "beam"]);
	expect(before.providers.find((p) => p.id === "modal")?.configured).toBe(false);
	expect(before.providers.find((p) => p.id === "beam")?.credentials[0].ref).toBe(
		"beam api token",
	);
	const updated = (await (
		await call("/compute/api/settings", "PUT", {
			workloads: { transforms: "beam", training: "modal" },
		})
	).json()) as { workloads: Record<string, string> };
	expect(updated.workloads.transforms).toBe("beam");
	expect(updated.workloads.training).toBe("modal");
	const bad = await call("/compute/api/settings", "PUT", { workloads: { transforms: "lambda" } });
	expect(bad.status).toBe(400);
	await call("/compute/api/settings", "PUT", {
		workloads: { transforms: "local", training: "local" },
	});
});

test("an unconfigured provider fails the job with the missing env names", async () => {
	await expect(
		runJob({ label: "x", workload: "transforms", runtime: "python", command: ["true"] }, "modal"),
	).rejects.toThrow(/FOSSANTIR_MODAL_URL/);
});

const runnerResult = (text: string) => ({
	exitCode: 0,
	error: null,
	stdout: "remote ok\n",
	stderr: "",
	outputs: { "out.txt": { base64: Buffer.from(text).toString("base64") } },
	seconds: 7200,
});

test("modal provider submits, polls and prices a gpu job against a mocked api", async () => {
	process.env.FOSSANTIR_MODAL_URL = "https://ws--fossantir-compute-api.modal.run";
	process.env.FOSSANTIR_MODAL_TOKEN_ID = "wk-test";
	process.env.FOSSANTIR_MODAL_TOKEN_SECRET = "ws-test";
	const seen: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
	let polls = 0;
	setComputeFetch(async (url, init) => {
		seen.push({
			url,
			method: init?.method ?? "GET",
			headers: init?.headers as Record<string, string>,
			body: init?.body as string | undefined,
		});
		if (url.endsWith("/jobs")) return Response.json({ id: "fc-123" });
		polls += 1;
		if (polls < 2) return Response.json({ state: "RUNNING" }, { status: 202 });
		return Response.json({ state: "SUCCEEDED", result: runnerResult("from modal") });
	});
	const job = await runJob(
		{
			label: "gpu",
			workload: "training",
			runtime: "python",
			command: ["python3", "train.py"],
			files: { "train.py": "print(1)" },
			outputs: [{ path: "out.txt" }],
			resources: { gpu: { type: "H100", count: 1 }, cpu: 2, memoryMb: 8192 },
		},
		"modal",
	);
	expect(job.handle).toBe("fc-123");
	expect(outputText(job.id, "out.txt")).toBe("from modal");
	expect(seen[0].headers["Modal-Key"]).toBe("wk-test");
	const wire = JSON.parse(seen[0].body ?? "{}");
	expect(wire.resources.gpu).toEqual({ type: "H100", count: 1 });
	expect(Buffer.from(wire.files["train.py"], "base64").toString()).toBe("print(1)");
	expect(seen[1].url).toBe("https://ws--fossantir-compute-api.modal.run/jobs/fc-123");
	expect(job.estimatedCostUsd).toBeCloseTo(2 * (3.95 + 2 * 0.047 + 8 * 0.008), 5);
	await expect(
		runJob(
			{
				label: "bad gpu",
				workload: "training",
				runtime: "python",
				command: ["true"],
				resources: { gpu: { type: "TPU", count: 1 } },
			},
			"modal",
		),
	).rejects.toThrow(/does not offer the TPU gpu/);
});

test("modal cancel calls the cancel route", async () => {
	process.env.FOSSANTIR_MODAL_URL = "https://m.modal.run";
	process.env.FOSSANTIR_MODAL_TOKEN_ID = "wk";
	process.env.FOSSANTIR_MODAL_TOKEN_SECRET = "ws";
	const urls: string[] = [];
	setComputeFetch(async (url) => {
		urls.push(url);
		if (url.endsWith("/jobs")) return Response.json({ id: "fc-9" });
		if (url.endsWith("/cancel")) return Response.json({});
		return Response.json({ state: "RUNNING" }, { status: 202 });
	});
	const { job } = await submitJob(
		{ label: "c", workload: "transforms", runtime: "python", command: ["true"] },
		"modal",
	);
	const cancelled = (await (await call(`/compute/api/jobs/${job.id}/cancel`, "POST")).json()) as {
		state: string;
	};
	expect(cancelled.state).toBe("CANCELLED");
	expect(urls).toContain("https://m.modal.run/jobs/fc-9/cancel");
	await settleJob(job.id);
});

test("beam provider routes to the right queue and reads result.json from task outputs", async () => {
	process.env.FOSSANTIR_BEAM_TOKEN = "beam-test";
	const seen: { url: string; method: string; auth?: string }[] = [];
	let polls = 0;
	setComputeFetch(async (url, init) => {
		seen.push({
			url,
			method: init?.method ?? "GET",
			auth: (init?.headers as Record<string, string>)?.Authorization,
		});
		if (url.includes("/taskqueue/")) return Response.json({ task_id: "t-1" });
		if (url.endsWith("/v2/task/t-1/")) {
			polls += 1;
			if (polls < 2) return Response.json({ status: "PENDING" });
			return Response.json({
				status: "COMPLETE",
				outputs: [{ name: "result.json", url: "https://app.beam.cloud/output/id/o-1" }],
			});
		}
		if (url.endsWith("/output/id/o-1")) return Response.json(runnerResult("from beam"));
		return new Response("no", { status: 404 });
	});
	const job = await runJob(
		{
			label: "beam",
			workload: "batch-inference",
			runtime: "node",
			command: ["node", "x.mjs"],
			outputs: [{ path: "out.txt" }],
		},
		"beam",
	);
	expect(seen[0].url).toBe("https://app.beam.cloud/taskqueue/fossantir-node");
	expect(seen[0].auth).toBe("Bearer beam-test");
	expect(outputText(job.id, "out.txt")).toBe("from beam");
	setComputeFetch(async (url) => {
		if (url.includes("/taskqueue/")) return Response.json({ task_id: "t-2" });
		return Response.json({ status: "TIMEOUT" });
	});
	await expect(
		runJob(
			{
				label: "slow",
				workload: "training",
				runtime: "python",
				command: ["true"],
				resources: { gpu: { type: "A10G", count: 1 } },
			},
			"beam",
		),
	).rejects.toThrow(/beam task ended as TIMEOUT/);
});

test("remote jobs stream big inputs and every output through disk-backed signed urls", async () => {
	const { fakeModal } = await import("./compute-fake-modal");
	const { blobPath, hasBlob, outputPath, releaseOutputs } = await import("../lib/compute");
	const server = Bun.serve({
		port: 0,
		fetch: async (req) => {
			const url = new URL(req.url);
			return (
				(await service.handle({ url, path: url.pathname, method: req.method, req, body: async () => undefined })) ??
				new Response("not found", { status: 404 })
			);
		},
	});
	process.env.FOSSANTIR_PUBLIC_URL = `http://127.0.0.1:${server.port}`;
	const big = `${"x".repeat(1024)}\n`.repeat(9 * 1024);
	const modal = fakeModal();
	try {
		const job = await runJob(
			{
				label: "stream",
				workload: "transforms",
				runtime: "python",
				command: ["python3", "-c", "d=open('big.txt').read(); open('copy.txt','w').write(d*2)"],
				files: { "big.txt": big },
				outputs: [{ path: "copy.txt" }],
			},
			"modal",
		);
		const [wire] = [...modal.jobs.values()].map((entry) => entry.job);
		expect(Object.keys(wire.files)).toEqual([]);
		expect(wire.inputs[0].url).toStartWith(`http://127.0.0.1:${server.port}/compute/api/io/`);
		expect(wire.outputs[0].url).toStartWith(`http://127.0.0.1:${server.port}/compute/api/io/`);
		expect(job.staged).toHaveLength(1);
		expect(hasBlob(job.staged?.[0] ?? "")).toBe(false);
		const path = outputPath(job.id, "copy.txt");
		expect(path).toBe(blobPath(`${job.id}/out/copy.txt`));
		expect(Bun.file(path ?? "").size).toBe(big.length * 2);
		releaseOutputs(job.id);
		expect(hasBlob(`${job.id}/out/copy.txt`)).toBe(false);
	} finally {
		modal.restore();
		server.stop(true);
	}
});

test("signed io urls stage inputs and accept outputs without a session", async () => {
	process.env.FOSSANTIR_PUBLIC_URL = "https://fossantir.example";
	const put = signedUrl("job-1/out.csv", "PUT");
	expect(put.startsWith("https://fossantir.example/compute/api/io/")).toBe(true);
	const token = put.split("/").at(-1) as string;
	expect(verifyToken(token, "PUT")).toBe("job-1/out.csv");
	expect(verifyToken(token, "GET")).toBeUndefined();
	expect(verifyToken(`${token.split(".")[0]}.forged`, "PUT")).toBeUndefined();
	const stored = await call(`/compute/api/io/${token}`, "PUT", undefined, "a,b\n1,2\n");
	expect(stored.status).toBe(204);
	const get = signedUrl("job-1/out.csv", "GET").split("/").at(-1) as string;
	const read = await call(`/compute/api/io/${get}`, "GET");
	expect(await read.text()).toBe("a,b\n1,2\n");
	const expired = signedUrl("job-1/out.csv", "GET", -5).split("/").at(-1) as string;
	expect((await call(`/compute/api/io/${expired}`, "GET")).status).toBe(403);
});

test("python requirements install into a cached environment per requirement set", async () => {
	const dir = (await import("node:fs")).mkdtempSync(
		`${(await import("node:os")).tmpdir()}/fossantir-venv-test-`,
	);
	process.env.FOSSANTIR_VENV_CACHE = dir;
	try {
		const spec = {
			label: "deps",
			workload: "transforms" as const,
			runtime: "python" as const,
			command: ["python3", "-c", "import six; print('six', six.__version__)"],
			requirements: ["six==1.16.0"],
		};
		const first = await runJob(spec, "local");
		expect(first.logs).toContain("built environment");
		expect(first.logs).toContain("six 1.16.0");
		const second = await runJob(spec, "local");
		expect(second.logs).toContain("reused environment");
		const broken = runJob({ ...spec, requirements: ["definitely-not-a-real-package-fossantir==9.9"] }, "local");
		await expect(broken).rejects.toThrow(/installing definitely-not-a-real-package-fossantir/);
	} finally {
		delete process.env.FOSSANTIR_VENV_CACHE;
		(await import("node:fs")).rmSync(dir, { recursive: true, force: true });
	}
});
