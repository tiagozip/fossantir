import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { startRun } from "../services/build2";

beforeAll(loadServices);

const call = async (method: string, path: string, prefix = "/build2/api", payload?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${prefix}${path}`);
	return response;
};

test("GET /builds/{jobRid}/{stepNumber}/logs reflects the selected run and cancellation", async () => {
	const dataset = resources.find((resource) => resource.type === "dataset");
	if (!dataset) throw new Error("missing seeded dataset");
	const run = await startRun(dataset.rid, "master");
	const path = `/builds/${encodeURIComponent(run.jobRid)}/0/logs`;
	const before = await call("GET", path);
	expect(before.status).toBe(200);
	expect(before.headers.get("content-type")).toBe("application/octet-stream");
	const initial = await before.text();
	expect(initial).toContain(`job ${run.jobRid} (build ${run.buildRid})`);
	expect(initial).toContain(`dataset: ${dataset.rid} (master)`);
	expect(initial).toContain(`status: ${run.status}`);
	expect((await call("DELETE", `/manager/jobs/${run.jobRid}`)).status).toBe(204);
	const after = await call("GET", path);
	expect(after.status).toBe(200);
	const canceled = await after.text();
	expect(canceled).toContain("status: CANCELED");
	expect(canceled).not.toBe(initial);
	expect((await call("GET", "/builds/missing/0/logs")).status).toBe(404);
	expect((await call("GET", `/builds/${encodeURIComponent(run.jobRid)}/not-a-step/logs`)).status).toBe(400);

	const jemmaBuild = await (await call("POST", "/builds?wait=true", "/jemma/api", { repositoryRid: "ri.stemma.main.repository.sample" })).json();
	const jemmaJob = jemmaBuild.allJobs[0]?.rid;
	expect(jemmaJob).toBeString();
	const jemmaLogs = await call("GET", `/builds/${encodeURIComponent(jemmaJob)}/0/logs`, "/jemma/api");
	expect(jemmaLogs.status).toBe(200);
	expect(jemmaLogs.headers.get("content-type")).toBe("application/octet-stream");
	expect(await jemmaLogs.text()).toContain("no python files");
	expect((await call("GET", `/builds/${encodeURIComponent(jemmaJob)}/999/logs`, "/jemma/api")).status).toBe(404);
	expect((await call("GET", "/builds/missing/0/logs", "/jemma/api")).status).toBe(404);
});
