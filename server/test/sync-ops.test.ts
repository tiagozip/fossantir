import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { branches, resources } from "../lib/store";
import type { Ctx } from "../router";
import svc from "../services/sync-service";

const source = `ri.foundry.main.dataset.syncops-${crypto.randomUUID()}`;
const target = `custom-${crypto.randomUUID()}`;
const stamp = new Date().toISOString();
resources.push({ rid: source, name: "source", type: "dataset", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp });
branches.push({ id: "master", rid: `ri.foundry-catalog.main.branch.${crypto.randomUUID()}`, datasetRid: source, parentBranchId: null, createdAt: stamp });
const request = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-sync/api${path}`);
	const response = await svc.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => payload ?? {} } satisfies Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const call = async (method: string, path: string, payload?: unknown) => {
	const response = await request(method, path, payload);
	expect(response.status).toBe(200);
	return response.json();
};

test("updating and deleting a sync and aborting sync jobs persists state", async () => {
	const path = `/sync2/dataset/${source}/branch/master/target/${target}/sync`;
	await call("PUT", path, { mode: "SNAPSHOT", syncSpec: { syncType: "CUSTOM" }, autoSync: true });
	const updated = await call("POST", path, { mode: "INCREMENTAL", autoSync: false });
	expect(updated.syncState.mode).toBe("INCREMENTAL");
	expect(updated.syncState.syncProperties).toEqual({ mode: "INCREMENTAL", syncSpec: { syncType: "CUSTOM" }, autoSync: false });
	const list = await call("GET", `/sync2/dataset/${source}/syncs`);
	expect(list[0].syncState.syncProperties.autoSync).toBe(false);
	const targets = await call("GET", `/targets/info?datasetRid=${source}`);
	expect(targets.find((entry: { targetName: string }) => entry.targetName === target)).toMatchObject({ targetType: "CUSTOM" });
	const other = await call("GET", "/targets/info?datasetRid=ri.foundry.main.dataset.airports");
	expect(other.some((entry: { targetName: string }) => entry.targetName === target)).toBe(false);

	const runA = call("POST", `/runner/dataset/${source}/branch/master/target/${target}/run`);
	const pendingA = await call("GET", `/runner/dataset/${source}/branch/master/target/${target}/jobs`);
	const jobA = pendingA.find((job: { status: string }) => job.status === "RUNNING");
	expect(jobA).toBeDefined();
	expect((await request("DELETE", `/jobs/${encodeURIComponent(jobA.jobRid)}`)).status).toBe(204);
	expect((await runA).status).toBe("ABORTED");
	const runB = call("POST", `/runner/dataset/${source}/branch/master/target/${target}/run`);
	const pendingB = await call("GET", `/runner/dataset/${source}/branch/master/target/${target}/jobs`);
	const jobB = pendingB.find((job: { status: string }) => job.status === "RUNNING");
	expect(jobB).toBeDefined();
	expect((await request("DELETE", `/runner/job/${encodeURIComponent(jobB.jobRid)}`)).status).toBe(204);
	expect((await runB).status).toBe("ABORTED");
	expect((await call("GET", `/runner/jobs/${encodeURIComponent(jobA.jobRid)}`)).status).toBe("ABORTED");
	expect((await call("GET", `/runner/jobs/${encodeURIComponent(jobB.jobRid)}`)).status).toBe("ABORTED");
	expect((await call("GET", `/sync2/dataset/${source}/syncs`))[0].syncState.lastSync.status).toBe("ABORTED");
	const stored = await kvGet<Array<{ jobRid: string; status: string }>>("sync-service", "jobs");
	for (const jobRid of [jobA.jobRid, jobB.jobRid]) {
		expect(stored?.find((job) => job.jobRid === jobRid)?.status).toBe("ABORTED");
	}
	expect((await request("DELETE", `/jobs/${encodeURIComponent(jobA.jobRid)}`)).status).toBe(204);
	expect((await request("DELETE", `/runner/job/${encodeURIComponent(jobB.jobRid)}`)).status).toBe(204);
	expect((await request("DELETE", "/jobs/ri.foundry-sync.main.job.missing")).status).toBe(404);

	expect((await request("DELETE", path)).status).toBe(204);
	expect(await call("GET", `/sync2/dataset/${source}/syncs`)).toEqual([]);
	expect((await request("DELETE", path)).status).toBe(404);
});
