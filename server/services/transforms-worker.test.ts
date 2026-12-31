import { expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import { resources } from "../lib/store";
import type { Ctx } from "../router";
import { runs } from "./job-tracker";
import transformsWorker from "./transforms-worker";

const call = async (method: string, path: string, reqBody?: unknown) => {
	const url = new URL(`http://localhost:6319/transforms-worker/api${path}`);
	const req = new Request(url.toString(), {
		method,
		headers: reqBody ? { "content-type": "application/json" } : {},
		body: reqBody !== undefined ? JSON.stringify(reqBody) : undefined,
	});
	const ctx: Ctx = {
		req,
		url,
		path: url.pathname,
		method,
		body: async () => (reqBody !== undefined ? reqBody : {}),
	};
	const res = await transformsWorker.handle(ctx);
	if (!res) throw new Error(`Unhandled: ${method} ${path}`);
	return res;
};

test("GET /transforms-worker/api returns empty paged list", async () => {
	const res = await call("GET", "");
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ values: [], nextPageToken: null });
});

test("GET /job-status/resource-constraints-mode returns RESOURCE_QUEUES", async () => {
	const res = await call("GET", "/job-status/resource-constraints-mode");
	expect(res.status).toBe(200);
	expect(await res.json()).toBe("RESOURCE_QUEUES");
});

test("GET /job-status/queue-state/v2/:jobRid returns queue state for known job and unsupported for unknown job", async () => {
	const seedRun = runs()[0];
	expect(seedRun).toBeDefined();

	const runningJobRid = "ri.foundry.main.job.tw-running-test";
	const waitingJobRid = "ri.foundry.main.job.tw-waiting-test";
	const now = new Date().toISOString();
	buildRuns.push(
		{
			buildRid: "ri.foundry.main.build.tw-running-test",
			jobRid: runningJobRid,
			datasetRid: seedRun.datasetRid,
			branch: "master",
			status: "RUNNING",
			startedAt: now,
			finishedAt: now,
		},
		{
			buildRid: "ri.foundry.main.build.tw-waiting-test",
			jobRid: waitingJobRid,
			datasetRid: seedRun.datasetRid,
			branch: "master",
			status: "WAITING",
			startedAt: now,
			finishedAt: now,
		},
	);

	try {
		const res = await call(
			"GET",
			`/job-status/queue-state/v2/${encodeURIComponent(seedRun.jobId)}`,
		);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.isSupported).toBe(true);
		expect(body.queueState.maximumResources).toEqual({ vCpus: 64, vGpus: 0 });
		expect(body.queueState.usedResources.vCpus).toBeGreaterThanOrEqual(2);
		expect(
			body.queueState.runningJobs.some(
				(j: { jobRid: string }) => j.jobRid === runningJobRid,
			),
		).toBe(true);
		expect(
			body.queueState.queuedJobs.some(
				(j: { jobRid: string }) => j.jobRid === waitingJobRid,
			),
		).toBe(true);

		const unknownRes = await call(
			"GET",
			"/job-status/queue-state/v2/ri.foundry.main.job.nonexistent-job-xyz",
		);
		expect(unknownRes.status).toBe(200);
		expect(await unknownRes.json()).toEqual({
			isSupported: false,
			queueState: null,
		});
	} finally {
		const rIdx = buildRuns.findIndex((r) => r.jobRid === runningJobRid);
		if (rIdx >= 0) buildRuns.splice(rIdx, 1);
		const wIdx = buildRuns.findIndex((r) => r.jobRid === waitingJobRid);
		if (wIdx >= 0) buildRuns.splice(wIdx, 1);
	}
});

test("GET /job-status/queue-state/queue-rid/:queueRid returns queue state for project or dataset queue and 404 for unknown", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	expect(ds).toBeDefined();
	const queueRid = `ri.resource-policy-manager.main.resource-queue.${ds?.rid}`;

	const res = await call(
		"GET",
		`/job-status/queue-state/queue-rid/${encodeURIComponent(queueRid)}`,
	);
	expect(res.status).toBe(200);
	const body = await res.json();
	expect(body.queueRid).toBe(queueRid);
	expect(body.maximumResources).toEqual({ vCpus: 64, vGpus: 0 });
	expect(Array.isArray(body.runningJobs)).toBe(true);
	expect(Array.isArray(body.queuedJobs)).toBe(true);

	const notFoundRes = await call(
		"GET",
		"/job-status/queue-state/queue-rid/ri.resource-policy-manager.main.resource-queue.nonexistent",
	);
	expect(notFoundRes.status).toBe(404);
});

test("GET /adjudication-info/module-versions/:moduleType and POST /adjudication-info/successful-versions", async () => {
	const modRes = await call(
		"GET",
		"/adjudication-info/module-versions/spark-module",
	);
	expect(modRes.status).toBe(200);
	const modBody = await modRes.json();
	expect(modBody.moduleType).toBe("spark-module");
	expect(modBody.runnableVersions).toContain("3.5.0-fossantir");

	const seedRun = runs()[0];
	const succRes = await call("POST", "/adjudication-info/successful-versions", {
		jobRid: seedRun.jobId,
		moduleType: "spark-module",
	});
	expect(succRes.status).toBe(200);
	const succBody = await succRes.json();
	expect(succBody.jobRid).toBe(seedRun.jobId);
	expect(succBody.successfulVersions).toContain("3.5.0-fossantir");
	expect(succBody.versions.length).toBeGreaterThan(0);
	expect(succBody.versions[0].datasetRid).toBe(seedRun.datasetRid);

	const unknownSuccRes = await call(
		"POST",
		"/adjudication-info/successful-versions",
		{
			jobRid: "ri.foundry.main.job.nonexistent-job-xyz",
			moduleType: "spark-module",
		},
	);
	expect(unknownSuccRes.status).toBe(200);
	const unknownSuccBody = await unknownSuccRes.json();
	expect(unknownSuccBody.successfulVersions).toEqual([]);
	expect(unknownSuccBody.versions).toEqual([]);
});
