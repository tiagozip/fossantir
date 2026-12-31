import { expect, test } from "bun:test";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { operationDispatch } from "./operation-dispatch";

const call = async (path: string, payload: unknown) => {
	const response = await operationDispatch("POST", `/job-tracker/api${path}`, payload);
	expect(response.status).toBe(200);
	return response.data;
};

test("job search v3 filters real build runs and preserves bulk request order", async () => {
	const id = crypto.randomUUID();
	const dataset = `ri.foundry.main.dataset.${id}`;
	const run = { buildRid: `ri.foundry.main.build.${id}`, jobRid: `ri.foundry.main.job.${id}`, datasetRid: dataset, branch: "master", status: "SUCCEEDED" as const, startedAt: "2026-11-01T00:00:00.000Z", finishedAt: "2026-11-01T00:00:01.000Z", transactionRid: `ri.foundry.main.transaction.${id}` };
	const earlierRun = { ...run, jobRid: `${run.jobRid}-earlier`, startedAt: "2026-10-31T23:59:59.000Z", finishedAt: run.startedAt };
	buildRuns.push(earlierRun, run);
	await saveBuildRuns();
	try {
		const request = { query: { type: "and", and: { queries: [{ type: "filter", filter: { type: "jobOutputRid", jobOutputRid: { values: [dataset] } } }, { type: "filter", filter: { type: "jobStatus", jobStatus: { values: ["SUCCEEDED"] } } }] } }, sortSpecs: [{ type: "BY_FINISHED_TIME", direction: "DESCENDING" }], pageSizeHint: 1 };
		const result = await call("/searchV3/jobs", request);
		expect(result.jobs.map((job: { jobId: string }) => job.jobId)).toEqual([run.jobRid]);
		expect(result.jobs[0].outputDatasetRids).toEqual([dataset]);
		expect(result.nextPageToken).toBe("1");
		const next = await call("/searchV3/jobs", { ...request, pageToken: result.nextPageToken });
		expect(next.jobs.map((job: { jobId: string }) => job.jobId)).toEqual([earlierRun.jobRid]);
		expect(next.nextPageToken).toBeNull();
		const missing = { query: { filter: { type: "jobOutputRid", jobOutputRid: { values: ["missing"] } } } };
		expect((await call("/searchV3/jobs", missing)).jobs).toEqual([]);
		const bulk = await call("/searchV3/jobs/bulk", [request, missing]);
		expect(bulk[0].jobs[0].jobId).toBe(run.jobRid);
		expect(bulk[1].jobs).toEqual([]);
		const either = { query: { or: { queries: [{ filter: { jobRid: { values: [run.jobRid] } } }, { filter: { jobRid: { values: [earlierRun.jobRid] } } }] } }, sortSpecs: [{ type: "BY_STARTED_TIME", direction: "ASCENDING" }] };
		expect((await call("/searchV3/jobs", either)).jobs.map((job: { jobId: string }) => job.jobId)).toEqual([earlierRun.jobRid, run.jobRid]);
		const excluded = { query: { not: { filter: { type: "jobRid", jobRid: { values: [run.jobRid] } } } } };
		expect((await call("/searchV3/jobs", excluded)).jobs.some((job: { jobId: string }) => job.jobId === run.jobRid)).toBe(false);
		expect((await operationDispatch("POST", "/job-tracker/api/searchV3/jobs/bulk", {})).status).toBe(400);
	} finally {
		for (const item of [run, earlierRun]) buildRuns.splice(buildRuns.indexOf(item), 1);
		await saveBuildRuns();
	}
});
