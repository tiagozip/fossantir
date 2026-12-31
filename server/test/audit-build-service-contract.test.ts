import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, currentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const send = async (method: string, path: string, value?: unknown, user = currentUser()) => {
	const url = new URL(`http://localhost/jemma/api${path}`);
	const response = await userContext.run(user, () => dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const call = async (method: string, path: string, value?: unknown): Promise<any> => {
	const response = await send(method, path, value);
	expect(response.status).toBe(200);
	return response.json();
};
const trigger = (repositoryRid: string) =>
	call("POST", "/builds?wait=true", {
		repositoryRid,
		jobs: [{ name: "Build", type: "foundry-run-build", parameters: { filePaths: ["a.py"], repositoryTarget: { repositoryRid, refName: "refs/heads/master" } } }],
	});

test("summaries and status reports carry the statuses and job reports the client reads", async () => {
	const repositoryRid = `repo-${crypto.randomUUID()}`;
	const summary = await trigger(repositoryRid);
	const buildRid = summary.build.rid;
	const [job] = summary.allJobs;
	expect(summary.buildStatus).toBe("SUCCEEDED");
	expect(job.type).toBe("foundry-run-build");
	expect(job.parameters.filePaths).toEqual(["a.py"]);
	expect(Number.isNaN(Date.parse(job.completedAt))).toBe(false);
	expect(summary.allJobStatusReports[job.rid]).toEqual({ jobRid: job.rid, jobStatus: "SUCCEEDED", jobCustomMetadata: {} });
	const { buildStatusReports } = await call("POST", "/builds/batch/status-report", { buildRids: [buildRid, "missing"] });
	expect(Object.keys(buildStatusReports)).toEqual([buildRid]);
	expect(buildStatusReports[buildRid].buildStatus).toBe("SUCCEEDED");
	expect(buildStatusReports[buildRid].jobStatusReports[job.rid].jobStatus).toBe("SUCCEEDED");
	const user = await createUser({ username: `build-other-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	const other: CurrentUser = { id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false };
	expect(await (await send("POST", "/builds/batch/status-report", { buildRids: [buildRid] }, other)).json()).toEqual({ buildStatusReports: {} });
	expect((await send("GET", `/builds/${buildRid}/full-summary`, undefined, other)).status).toBe(404);
});

test("the build graph starts at the newest build and maps jobs to plain statuses", async () => {
	const repositoryRid = `repo-${crypto.randomUUID()}`;
	const older = await trigger(repositoryRid);
	const newer = await trigger(repositoryRid);
	const first = await call("GET", `/builds/graph?repositoryRid=${repositoryRid}&pageSize=1`);
	expect(first.values.map((build: { rid: string }) => build.rid)).toEqual([newer.build.rid]);
	expect(first.jobStatus).toEqual({ [newer.allJobs[0].rid]: "SUCCEEDED" });
	expect(first.jobs[0].parameters.repositoryTarget.refName).toBe("refs/heads/master");
	const from = await call("GET", `/builds/graph?repositoryRid=${repositoryRid}&startBuildRid=${older.build.rid}`);
	expect(from.values.map((build: { rid: string }) => build.rid)).toEqual([older.build.rid]);
});
