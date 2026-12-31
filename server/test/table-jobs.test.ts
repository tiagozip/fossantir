import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { operationDispatch } from "./operation-dispatch";

const call = (method: string, path: string, payload?: unknown) =>
	operationDispatch(method, `/tables/api${path}`, payload);

test("table jobs persist reported external queries and serve single and batch details", async () => {
	const jobRid = `ri.foundry.main.job.${crypto.randomUUID()}`;
	const tableRid = `ri.tables.main.table.${crypto.randomUUID()}`;
	expect((await call("GET", `/jobs/${jobRid}`)).status).toBe(404);
	const link = { type: "bigquery", bigquery: "https://console.cloud.google.com/bigquery?j=1" };
	const saved = await call("PUT", `/jobs/${jobRid}`, { tableRid, externalLink: link, query: "select 1" });
	expect(saved.status).toBe(200);
	expect(saved.data.externalLinks[tableRid]).toEqual(link);
	const fetched = await call("GET", `/jobs/${jobRid}`);
	expect(fetched.data.externalLinks[tableRid]).toEqual(link);
	expect(fetched.status).toBe(200);
	expect(fetched.data.queries[tableRid]).toBe("select 1");
	const secondTable = `ri.tables.main.table.${crypto.randomUUID()}`;
	const secondLink = { type: "url", url: "https://example.com/second" };
	await call("PUT", `/jobs/${jobRid}`, { tableRid: secondTable, externalLink: secondLink, query: "select 3" });
	const merged = await call("GET", `/jobs/${jobRid}`);
	expect(merged.data.externalLinks).toEqual({ [tableRid]: link, [secondTable]: secondLink });
	expect(merged.data.queries).toEqual({ [tableRid]: "select 1", [secondTable]: "select 3" });
	const batch = await call("POST", "/jobs/batch", [jobRid, "missing"]);
	expect(batch.status).toBe(200);
	expect(Object.keys(batch.data.jobs)).toEqual([jobRid]);
	expect(batch.data.externalLinks[tableRid]).toEqual(link);
	expect(batch.data.jobs[jobRid].queries[tableRid]).toBe("select 1");
	const otherJob = `ri.foundry.main.job.${crypto.randomUUID()}`;
	const otherTable = `ri.tables.main.table.${crypto.randomUUID()}`;
	await call("PUT", `/jobs/${otherJob}`, { tableRid: otherTable, externalLink: { type: "url", url: "https://example.com/other" }, query: "select 2" });
	const selected = await call("POST", "/jobs/batch", { jobRids: [otherJob] });
	expect(selected.data.jobs[jobRid]).toBeUndefined();
	expect(selected.data.externalLinks[tableRid]).toBeUndefined();
	expect(selected.data.jobs[otherJob].queries[otherTable]).toBe("select 2");
	const stored = await kvGet<{ externalLinks: Record<string, unknown> }>("table-jobs", jobRid);
	expect(stored?.externalLinks[tableRid]).toEqual(link);
});

test("batch job details include requested persisted build runs without reported queries", async () => {
	const id = crypto.randomUUID();
	const run = {
		buildRid: `ri.foundry.main.build.${id}`,
		jobRid: `ri.foundry.main.job.${id}`,
		datasetRid: `ri.foundry.main.dataset.${id}`,
		branch: "master",
		status: "SUCCEEDED" as const,
		startedAt: "2026-11-01T00:00:00.000Z",
		finishedAt: "2026-11-01T00:00:01.000Z",
	};
	buildRuns.push(run);
	await saveBuildRuns();
	try {
		const batch = await call("POST", "/jobs/batch", [run.jobRid]);
		expect(batch.data.jobs[run.jobRid]).toMatchObject({
			jobRid: run.jobRid,
			status: "SUCCEEDED",
			outputDatasetRids: [run.datasetRid],
		});
		expect(batch.data.externalLinks).toEqual({});
		const single = await call("GET", `/jobs/${run.jobRid}`);
		expect(single.status).toBe(200);
		expect(single.data).toMatchObject({ jobRid: run.jobRid, status: "SUCCEEDED", outputDatasetRids: [run.datasetRid] });
		expect(single.data.queries).toEqual({});
	} finally {
		buildRuns.splice(buildRuns.indexOf(run), 1);
		await saveBuildRuns();
	}
});
