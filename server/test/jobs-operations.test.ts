import { expect, test } from "bun:test";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import jobTracker from "../services/job-tracker";

const overviewPath = "/job-tracker/api/jobs";
const recentPath = "/job-tracker/api/jobs/mostRecentJobsForDatasets";
const recentV2Path = "/job-tracker/api/jobs/mostRecentJobsForDatasetsV2";
const call = async (path: string, payload: unknown, headers?: Record<string, string>) => {
	const url = new URL(path, "http://localhost");
	const response = await jobTracker.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST", headers }),
		body: async () => payload,
	});
	expect(response?.status).toBe(200);
	return response?.json();
};

test("jobs overview and both recent-job operations select the latest matching persisted run", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const id = crypto.randomUUID();
	const run = {
		buildRid: `ri.foundry.main.build.${id}`,
		jobRid: `ri.foundry.main.job.${id}`,
		datasetRid,
		branch: "develop",
		status: "FAILED" as const,
		startedAt: "2099-01-01T00:00:00.000Z",
		finishedAt: "2099-01-01T00:01:00.000Z",
	};
	buildRuns.push(run);
	await saveBuildRuns();
	try {
		const overview = await call(overviewPath, { jobFilter: { outputDatasetRids: [datasetRid], branchIds: ["develop"] }, limit: 1 });
		expect(overview.jobDetails[0].jobId).toBe(run.jobRid);
		expect((await call(overviewPath, { jobFilter: { statuses: ["SUCCEEDED"], branchIds: ["develop"] } })).jobDetails).toEqual([]);
		const recent = await call(recentPath, [datasetRid]);
		expect(recent[datasetRid].jobId).toBe(run.jobRid);
		const succeeded = await call(recentPath, [datasetRid], { "Job-Status": "SUCCEEDED" });
		expect(succeeded[datasetRid]).toMatchObject({ jobStatus: "SUCCEEDED", jobId: "ri.foundry.main.job.flights-seed" });
		expect(await call(recentPath, ["unknown"])).toEqual({});
		const v2 = await call(recentV2Path, { outputDatasetRids: [datasetRid], branchIds: ["develop"], statuses: ["FAILED"] });
		expect(v2[datasetRid].jobId).toBe(run.jobRid);
		expect(await call(recentV2Path, { outputDatasetRids: ["unknown"] })).toEqual({});
	} finally {
		buildRuns.splice(buildRuns.indexOf(run), 1);
		await saveBuildRuns();
	}
});
