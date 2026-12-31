import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import jemma from "../services/jemma";

test("jemma build lifecycle and pagination", async () => {
	const createCtx: Ctx = {
		path: "/jemma/api/builds",
		url: new URL("http://localhost/jemma/api/builds?wait=true"),
		method: "POST",
		req: new Request("http://localhost/jemma/api/builds", { method: "POST" }),
		body: async () => ({ repositoryRid: "test-repo" }),
	};
	const createRes = await jemma.handle(createCtx);
	expect(createRes).toBeDefined();
	const createData = await createRes!.json();
	expect(createData.buildStatus).toBe("SUCCEEDED");
	expect(createData.allJobs.length).toBe(1);

	const buildRid = createData.build.rid;
	const jobRid = createData.allJobs[0].rid;
	const lookupUrl = new URL("http://localhost/jemma/api/builds/batch/builds-for-jobs");
	const lookup = await jemma.handle({
		path: lookupUrl.pathname, url: lookupUrl, method: "POST",
		req: new Request(lookupUrl, { method: "POST" }),
		body: async () => ({ jobRids: [jobRid, "missing-job"] }),
	});
	expect(lookup?.status).toBe(200);
	expect(await lookup!.json()).toEqual({ buildRidsByJobRid: { [jobRid]: buildRid } });

	const logsCtx: Ctx = {
		path: `/jemma/api/builds/${jobRid}/0/logs`,
		url: new URL(`http://localhost/jemma/api/builds/${jobRid}/0/logs`),
		method: "GET",
		req: new Request(`http://localhost/jemma/api/builds/${jobRid}/0/logs`, {
			method: "GET",
		}),
		body: async () => ({}),
	};
	const logsRes = await jemma.handle(logsCtx);
	expect(logsRes).toBeDefined();
	const logsData = await logsRes!.text();
	expect(logsRes!.status).toBe(200);
	expect(logsRes!.headers.get("content-type")).toBe("application/octet-stream");
	expect(logsData).toBe("no python files");
	const invalidLogUrl = new URL(`http://localhost/jemma/api/builds/${jobRid}/step-one/logs`);
	const invalidLog = await jemma.handle({ path: invalidLogUrl.pathname, url: invalidLogUrl, method: "GET", req: new Request(invalidLogUrl), body: async () => ({}) });
	expect(invalidLog?.status).toBe(404);

	const reportUrl = new URL("http://localhost/jemma/api/builds/batch/status-report");
	const report = await jemma.handle({
		path: reportUrl.pathname,
		url: reportUrl,
		method: "POST",
		req: new Request(reportUrl, { method: "POST" }),
		body: async () => ({ buildRids: [buildRid, "missing-build"] }),
	});
	expect(report?.status).toBe(200);
	expect(await report!.json()).toEqual({
		buildStatusReports: {
			[buildRid]: { buildRid, buildStatus: "SUCCEEDED", jobStatusReports: { [jobRid]: { jobRid, jobStatus: "SUCCEEDED", jobCustomMetadata: {} } } },
		},
	});

	const scanCtx: Ctx = {
		path: `/jemma/api/builds/${jobRid}/code-scan-report`,
		url: new URL(
			`http://localhost/jemma/api/builds/${jobRid}/code-scan-report`,
		),
		method: "GET",
		req: new Request(
			`http://localhost/jemma/api/builds/${jobRid}/code-scan-report`,
			{ method: "GET" },
		),
		body: async () => ({}),
	};
	const scanRes = await jemma.handle(scanCtx);
	expect(scanRes).toBeDefined();
	const scanData = await scanRes!.json();
	expect(scanData).toEqual({ report: "No issues found", issues: [] });

	const graphCtx: Ctx = {
		path: "/jemma/api/builds/graph",
		url: new URL("http://localhost/jemma/api/builds/graph?pageSize=1"),
		method: "GET",
		req: new Request("http://localhost/jemma/api/builds/graph?pageSize=1", {
			method: "GET",
		}),
		body: async () => ({}),
	};
	const graphRes = await jemma.handle(graphCtx);
	expect(graphRes).toBeDefined();
	const graphData = await graphRes!.json();
	expect(graphData.values.length).toBe(1);
	expect(graphData.jobs.length).toBe(1);
});
