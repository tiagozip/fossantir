import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { buildRuns } from "../lib/build-runs";
import { setDependencies } from "../lib/dependency-graph";
import { branches, now, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { startRun } from "../services/build2";

beforeAll(loadServices);

const datasetRid = "ri.foundry.main.dataset.flights";
const ensureDataset = (name: string) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const at = now();
	if (!resources.some((resource) => resource.rid === rid))
		resources.push({ rid, name, type: "dataset", parent: null, createdBy: "test", createdAt: at, updatedAt: at });
	if (!branches.some((branch) => branch.datasetRid === rid && branch.id === "master"))
		branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${name}-master`, datasetRid: rid, parentBranchId: null, createdAt: at });
	return rid;
};
const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`/build2/api${path}`, "http://localhost");
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const post = async (path: string, payload: unknown) => {
	const response = await call("POST", path, payload);
	expect(response.status).toBe(200);
	return response.json();
};

test("manager cancellations persist and distinguish missing jobs", async () => {
	const build = await startRun(datasetRid, "master");
	const job = await startRun(datasetRid, "master");
	expect((await call("DELETE", `/manager/builds/${build.buildRid}`)).status).toBe(204);
	const afterBuild = await kvGet<typeof buildRuns>("build2", "runs");
	expect(afterBuild?.find((item) => item.jobRid === build.jobRid)?.status).toBe("CANCELED");
	expect(afterBuild?.find((item) => item.jobRid === job.jobRid)?.status).toBe(job.status);
	expect((await call("DELETE", `/manager/jobs/${job.jobRid}`)).status).toBe(204);
	const afterJob = await kvGet<typeof buildRuns>("build2", "runs");
	expect(afterJob?.find((item) => item.jobRid === job.jobRid)?.status).toBe("CANCELED");
	expect((await call("DELETE", "/manager/jobs/missing")).status).toBe(404);
	expect((await call("DELETE", "/manager/builds/missing")).status).toBe(404);
});

test("manager resolves dependency graphs without launching builds", async () => {
	const downstream = ensureDataset("manager-downstream");
	await setDependencies(downstream, [{ rid: datasetRid }]);
	try {
		const count = buildRuns.length;
		for (const path of ["/manager/resolveBuild", "/manager/resolveBuild2", "/manager/resolve-build2-on-behalf"]) {
			const result = await post(path, { datasetRids: [downstream], includeUpstream: true });
			expect(result.datasetRids.indexOf(datasetRid)).toBeGreaterThanOrEqual(0);
			expect(result.datasetRids.indexOf(datasetRid)).toBeLessThan(result.datasetRids.indexOf(downstream));
			expect(result.dependencies[downstream]).toEqual([datasetRid]);
			const single = await post(path, { datasetRid: downstream });
			expect(single.datasetRids).toEqual([downstream]);
			expect(single.dependencies[downstream]).toEqual([]);
		}
		expect(buildRuns.length).toBe(count);
	} finally {
		await setDependencies(downstream, []);
	}
});

test("manager persists submitted job specs and reruns with debug parameters", async () => {
	const result = await post("/manager/put-jobspec-and-build", {
		jobSpec: { workerType: "SNAPSHOT", runtimeParameters: { label: "tiny" }, outputSpecs: [{ outputType: "dataset", datasetLocator: { datasetRid, branchId: "master" } }] },
	});
	const stored = await (await call("GET", `/jobspecs/${result.jobSpecRid}`)).json();
	expect(stored.runtimeParameters).toEqual({ label: "tiny" });
	expect(result.jobRid).toBeTruthy();
	expect((await kvGet<Record<string, unknown>>("build2", "submitted-job-specs"))?.[result.jobSpecRid]).toEqual(stored);
	const rerun = await post("/manager/rerun-job-with-debug", { jobRid: result.jobRid, debugParameters: { pinnedContainerVersion: "local" } });
	expect(rerun.buildRid).not.toBe(result.buildRid);
	const run = buildRuns.find((item) => item.buildRid === rerun.buildRid);
	expect(run?.datasetRid).toBe(datasetRid);
	expect(JSON.parse(run?.jobDetails ?? "{}").debugParameters.pinnedContainerVersion).toBe("local");
});

test("manager starts branch builds and submits selected datasets", async () => {
	const run = await startRun(datasetRid, "master");
	const requests = [
		["/manager/runBuild/branches/master", { jobSpecRids: [`${run.jobRid}:spec`] }],
		["/manager/runDatasetBuild/branches/master", { datasetRid }],
		["/manager/submit-build-on-behalf", { branch: "master", jobSpecSelections: [{ type: "single", single: { datasetRid } }] }],
		["/manager/submit-scheduled-build", { branch: "master", datasetRid }],
	] as const;
	for (const [path, request] of requests) {
		const result = await post(path, request);
		const report = await (await call("GET", `/info/builds/${result.buildRid}`)).json();
		expect(report.datasetRids).toEqual([datasetRid]);
		expect(report.branch).toBe("master");
		expect(report.status).toBe("SUCCEEDED");
		expect((await kvGet<typeof buildRuns>("build2", "runs"))?.some((item) => item.buildRid === result.buildRid)).toBe(true);
	}
	const allowed = await post("/manager/can-rerun-builds", { buildRids: [run.buildRid, "missing"] });
	expect(allowed).toEqual({ [run.buildRid]: true, missing: false });
});

test("manager policy queries reflect persisted changes", async () => {
	const policy = { type: "never", never: {} };
	expect((await call("POST", "/manager/set-policies", [{ datasetRid, buildPolicy: policy }])).status).toBe(204);
	const single = await (await call("GET", `/manager/policies/${datasetRid}`)).json();
	expect(single.defaultBuildPolicy).toEqual(policy);
	expect(await post("/manager/get-policies", { datasetRids: [datasetRid] })).toEqual({ [datasetRid]: single });
	expect((await kvGet<Record<string, unknown>>("build2", "policies"))?.[datasetRid]).toEqual(single);
	expect((await call("POST", "/manager/remove-policies", [{ datasetRid }])).status).toBe(204);
	const reset = await (await call("GET", `/manager/policies/${datasetRid}`)).json();
	expect(reset.defaultBuildPolicy.type).toBe("always");
});
