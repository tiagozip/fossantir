import { expect, test } from "bun:test";
import { setDependencies } from "../lib/dependency-graph";
import { buildRuns } from "../lib/build-runs";
import { branches, now, resources } from "../lib/store";
import type { Ctx } from "../router";
import build2, { startRun } from "./build2";
import eddie from "./eddie";

const outputDataset = (name: string) => {
	const rid = `ri.foundry.main.dataset.${name}`;
	const ts = now();
	if (!resources.some((r) => r.rid === rid)) {
		resources.push({
			rid,
			name,
			type: "dataset",
			parent: null,
			createdBy: "test",
			createdAt: ts,
			updatedAt: ts,
		});
	}
	if (!branches.some((b) => b.datasetRid === rid && b.id === "master")) {
		branches.push({
			id: "master",
			rid: `ri.foundry-catalog.main.branch.${name}-master`,
			datasetRid: rid,
			parentBranchId: null,
			createdAt: ts,
		});
	}
	return rid;
};

const eddieCall = async (path: string, method = "GET", payload = {}) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const response = await eddie.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response.json();
};

const pushGraph = async (snapshot: Record<string, unknown>) => {
	const created = await eddieCall(
		"/pipelines-v2/create-with-initial-display",
		"POST",
		{
			createRequest: { name: "Build2 test pipeline", parentFolder: "project" },
		},
	);
	await eddieCall(
		`/pipelines-v2/${created.pipeline.rid}/sandboxes/${created.initialSandbox.id}/push`,
		"POST",
		{ snapshot, message: "graph" },
	);
};

const call = async (method: string, path: string, reqBody?: unknown) => {
	const url = new URL(`http://localhost:6212/build2/api${path}`);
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
	const res = await build2.handle(ctx);
	if (!res) throw new Error(`Unhandled: ${method} ${path}`);
	return res;
};

test("GET /builds/graph returns builds, jobs, and statuses", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	expect(ds).toBeDefined();
	const run = await startRun(ds?.rid ?? "", "master");

	const res = await call("GET", "/builds/graph");
	expect(res.status).toBe(200);
	const data = await res.json();
	expect(Array.isArray(data.builds)).toBe(true);
	expect(data.builds.length).toBeGreaterThan(0);
	expect(
		data.builds.some((b: { buildRid: string }) => b.buildRid === run.buildRid),
	).toBe(true);
	expect(data.jobs.some((j: { rid: string }) => j.rid === run.jobRid)).toBe(
		true,
	);
	expect(data.buildStatus[run.buildRid]).toBe(run.status);
	expect(data.jobStatus[run.jobRid]).toBe(run.status);

	const filtered = await (
		await call(
			"GET",
			`/builds/graph?repositoryRid=${encodeURIComponent(ds?.rid ?? "")}&ref=master&pageSize=1`,
		)
	).json();
	expect(filtered.builds.length).toBe(1);
});

test("abort build, job step logs, and code-scan-report", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	const run = await startRun(ds?.rid ?? "", "master");

	const logsRes = await call(
		"GET",
		`/builds/${encodeURIComponent(run.jobRid)}/0/logs`,
	);
	expect(logsRes.status).toBe(200);
	const logsText = await logsRes.text();
	expect(logsText).toContain(run.jobRid);
	expect(logsText).toContain(run.buildRid);

	const scanRes = await call(
		"GET",
		`/builds/${encodeURIComponent(run.jobRid)}/code-scan-report`,
	);
	expect(scanRes.status).toBe(200);
	const scanJson = JSON.parse(await scanRes.text());
	expect(scanJson.jobRid).toBe(run.jobRid);
	expect(Array.isArray(scanJson.findings)).toBe(true);

	const abortRes = await call(
		"POST",
		`/builds/${encodeURIComponent(run.buildRid)}/abort`,
	);
	expect(abortRes.status).toBe(204);

	const summaryRes = await call(
		"GET",
		`/builds/${encodeURIComponent(run.buildRid)}/full-summary`,
	);
	const summary = await summaryRes.json();
	expect(summary.buildStatus).toBe("CANCELED");
});

test("running builds and build events with offset", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	const offsetBefore = await (await call("GET", "/info/events/offset")).json();
	expect(typeof offsetBefore).toBe("number");

	const runningRun = await startRun(ds?.rid ?? "", "master");
	const stored = buildRuns.find((r) => r.buildRid === runningRun.buildRid);
	if (stored) stored.status = "RUNNING";

	const runningRes = await call("POST", "/info/builds/running", {
		datasetRids: [ds?.rid ?? ""],
		branch: "master",
	});
	const runningList = await runningRes.json();
	expect(
		runningList.some(
			(b: { buildRid: string }) => b.buildRid === runningRun.buildRid,
		),
	).toBe(true);

	if (stored) stored.status = "SUCCEEDED";

	const offsetAfter = await (await call("GET", "/info/events/offset")).json();
	expect(offsetAfter).toBe(offsetBefore + 1);

	const eventsRes = await call(
		"POST",
		`/info/events?lastSeenOffset=${offsetBefore}`,
		{},
	);
	const eventsData = await eventsRes.json();
	expect(eventsData.lastSeenOffset).toBe(offsetAfter);
	expect(
		eventsData.events.some(
			(e: { buildRid: string }) => e.buildRid === runningRun.buildRid,
		),
	).toBe(true);
});

test("decorated build/job reports, build groups, and job queues", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	const run = await startRun(ds?.rid ?? "", "master");

	const decBuilds = await (
		await call("POST", "/info/builds/decorated", {
			buildRids: [run.buildRid],
		})
	).json();
	expect(decBuilds[run.buildRid]?.buildRid).toBe(run.buildRid);
	expect(decBuilds[run.buildRid]?.jobReports?.[run.jobRid]?.jobRid).toBe(
		run.jobRid,
	);

	const decJobs = await (
		await call("POST", "/info/jobs/decorated", {
			jobRids: [run.jobRid],
		})
	).json();
	expect(decJobs[run.jobRid]?.jobRid).toBe(run.jobRid);
	expect(decJobs[run.jobRid]?.jobSpec?.rid).toBe(`${run.jobRid}:spec`);

	const groupRid = `${run.buildRid}:group`;
	const groups = await (
		await call("POST", "/info/groups", { buildGroupRids: [groupRid] })
	).json();
	expect(groups[groupRid]?.buildGroupRid).toBe(groupRid);
	expect(groups[groupRid]?.branchFallbacks?.branches).toEqual(["master"]);

	const singleGroup = await (
		await call("GET", `/info/build-groups/${encodeURIComponent(groupRid)}`)
	).json();
	expect(singleGroup.buildGroupRid).toBe(groupRid);

	const queues = await (
		await call("POST", "/info/queues", {
			datasetRids: [ds?.rid ?? ""],
			branch: "master",
		})
	).json();
	const queue = queues[ds?.rid ?? ""];
	expect(queue).toBeDefined();
	expect(Array.isArray(queue.jobRids)).toBe(true);
	expect(queue.maximumResources).toEqual({ vCpus: 8, vGpus: 0 });
});

test("manager can-* endpoints check actual build and job state", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	const run = await startRun(ds?.rid ?? "", "master");

	const canRerun = await (
		await call(
			"GET",
			`/manager/can-rerun-build/${encodeURIComponent(run.buildRid)}`,
		)
	).json();
	expect(canRerun).toBe(true);

	const canRerunMissing = await (
		await call("GET", "/manager/can-rerun-build/ri.foundry.main.build.missing")
	).json();
	expect(canRerunMissing).toBe(false);

	const canDebug = await (
		await call(
			"GET",
			`/manager/can-rerun-job-with-debug/${encodeURIComponent(run.jobRid)}`,
		)
	).json();
	expect(canDebug).toBe(true);

	const canCancelBatch = await (
		await call("POST", "/manager/can-cancel-jobs-in-builds", {
			buildRids: [run.buildRid, "ri.foundry.main.build.missing"],
		})
	).json();
	expect(canCancelBatch[run.buildRid]).toBe(true);
	expect(canCancelBatch["ri.foundry.main.build.missing"]).toBe(false);

	const delRes = await call(
		"DELETE",
		`/manager/builds/${encodeURIComponent(run.buildRid)}`,
	);
	expect(delRes.status).toBe(204);

	const canCancelAfter = await (
		await call(
			"GET",
			`/manager/can-cancel-jobs-in-build/${encodeURIComponent(run.buildRid)}`,
		)
	).json();
	expect(canCancelAfter).toBe(false);
});

test("job spec endpoints return specs, branches, permissions, and events", async () => {
	const ds = resources.find((r) => r.rid === "ri.foundry.main.dataset.flights");
	expect(ds).toBeDefined();
	const run = await startRun(ds?.rid ?? "", "master");
	const specRid = `${run.jobRid}:spec`;

	const datasetSpecsRes = await call(
		"GET",
		`/jobspecs/datasets/${encodeURIComponent(run.datasetRid)}`,
	);
	expect(datasetSpecsRes.status).toBe(200);
	const datasetSpecs = await datasetSpecsRes.json();
	expect(datasetSpecs[0].jobSpec.rid).toBe(specRid);

	const forDataset = await (
		await call("POST", "/jobspecs/get-jobspec-for-dataset", {
			datasetRid: run.datasetRid,
			branch: "master",
		})
	).json();
	expect(forDataset.jobSpec.rid).toBe(specRid);

	const forDatasets = await (
		await call("POST", "/jobspecs/get-jobspecs-for-datasets", {
			datasetRids: [run.datasetRid],
			branch: "master",
		})
	).json();
	expect(forDatasets[run.datasetRid].jobSpec.rid).toBe(specRid);

	const branchesData = await (
		await call("POST", "/jobspecs/get-branches", { datasetRid: run.datasetRid })
	).json();
	expect(branchesData).toContain("master");

	const canRun = await (
		await call("POST", "/jobspecs/can-run-jobspecs", {
			jobSpecRids: [specRid, "missing"],
		})
	).json();
	expect(canRun[specRid]).toBe(true);
	expect(canRun.missing).toBe(false);

	const hasSpec = await (
		await call("POST", "/jobspecs/has-job-spec-with-sever", {
			datasetRid: run.datasetRid,
			branch: "master",
		})
	).json();
	expect(hasSpec).toBe(true);

	const offset = await (await call("GET", "/jobspecs/events/offset")).json();
	expect(typeof offset).toBe("number");
	const events = await (
		await call("POST", "/jobspecs/events?lastSeenOffset=0", {})
	).json();
	expect(events.events.some((e: { jobSpecRid: string }) => e.jobSpecRid === specRid)).toBe(true);
});

test("downstream and upstream jobspecs follow pipeline dependencies", async () => {
	const output = outputDataset("build2_downstream_output");
	await pushGraph({
		transforms: [
			{
				id: "slim",
				type: "select",
				input: "ri.foundry.main.dataset.flights",
				columns: ["flight_id", "origin"],
			},
		],
		targets: [{ datasetRid: output, input: "slim" }],
	});
	const run = await startRun(output, "master");
	expect(run.status).toBe("SUCCEEDED");

	const downstream = await (
		await call("POST", "/jobspecs/branches/master/downstream-jobspecs", {
			datasetRids: ["ri.foundry.main.dataset.flights"],
			datasetRidsToIgnore: [],
			depth: 1,
		})
	).json();
	expect(downstream.map((item: { jobSpec: { rid: string } }) => item.jobSpec.rid)).toContain(
		`${run.jobRid}:spec`,
	);
	expect(downstream[0].jobSpec.inputSpecs[0].datasetLocator.datasetRid).toBe(
		"ri.foundry.main.dataset.flights",
	);

	const upstream = await (
		await call("POST", "/jobspecs/branches/master/upstream-jobspecs", {
			datasetRids: [output],
			depth: 1,
		})
	).json();
	expect(
		upstream.some(
			(item: { jobSpec: { outputSpecs: { datasetLocator: { datasetRid: string } }[] } }) =>
				item.jobSpec.outputSpecs[0].datasetLocator.datasetRid ===
				"ri.foundry.main.dataset.flights",
		),
	).toBe(true);
});

test("submitBuild orders multi-dataset runs by lineage", async () => {
	const first = outputDataset("build2_lineage_first");
	const second = outputDataset("build2_lineage_second");
	await setDependencies(second, [{ rid: first }]);
	const response = await (
		await call("POST", "/manager/submitBuild", {
			datasetRids: [second, first],
			branch: "master",
		})
	).json();
	expect(response.builds).toHaveLength(2);
	expect(response.builds[0].jobs[0].outputDatasetRids).toEqual([first]);
	expect(response.builds[1].jobs[0].outputDatasetRids).toEqual([second]);
});

test("build and info batches accept recovered wrapper names", async () => {
	const ds = resources.find((r) => r.type === "dataset");
	const run = await startRun(ds?.rid ?? "", "master");

	const builds = await (
		await call("POST", "/info/builds", { buildRids: [run.buildRid] })
	).json();
	expect(builds[run.buildRid].buildRid).toBe(run.buildRid);

	const jobs = await (
		await call("POST", "/info/jobs3", { jobRids: [run.jobRid] })
	).json();
	expect(jobs[run.jobRid].jobRid).toBe(run.jobRid);

	const groups = await (
		await call("POST", "/info/groups", {
			buildGroupRids: [`${run.buildRid}:group`],
		})
	).json();
	expect(groups[`${run.buildRid}:group`].buildRids).toEqual([run.buildRid]);

	const status = await (
		await call("POST", "/builds/batch/status-report", {
			buildRids: [run.buildRid],
		})
	).json();
	expect(status[run.buildRid].buildStatus).toBe(run.status);

	const buildsForJobs = await (
		await call("POST", "/builds/batch/builds-for-jobs", {
			jobRids: [run.jobRid],
		})
	).json();
	expect(buildsForJobs[run.jobRid]).toBe(run.buildRid);
});

test("manager build policies get, set, and remove", async () => {
	const dsRid = "ri.foundry.main.dataset.policy-test";

	const initial = await (
		await call("GET", `/manager/policies/${encodeURIComponent(dsRid)}`)
	).json();
	expect(initial.defaultBuildPolicy).toEqual({ type: "always", always: {} });
	expect(initial.branchBuildPolicies).toEqual({});

	const setRes = await call("POST", "/manager/set-policies", [
		{
			datasetRid: dsRid,
			branch: "master",
			buildPolicy: {
				type: "frequency",
				frequency: { duration: "PT20M" },
			},
		},
	]);
	expect(setRes.status).toBe(204);

	const batchPolicies = await (
		await call("POST", "/manager/get-policies", { datasetRids: [dsRid] })
	).json();
	expect(batchPolicies[dsRid]?.branchBuildPolicies?.master).toEqual({
		type: "frequency",
		frequency: { duration: "PT20M" },
	});

	const removeRes = await call("POST", "/manager/remove-policies", [
		{ datasetRid: dsRid, branch: "master" },
	]);
	expect(removeRes.status).toBe(204);

	const afterRemove = await (
		await call("GET", `/manager/policies/${encodeURIComponent(dsRid)}`)
	).json();
	expect(afterRemove.branchBuildPolicies.master).toBeUndefined();
});
