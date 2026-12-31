import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { branches, files, resources, transactions } from "../lib/store";
import type { Ctx } from "../router";
import syncService from "../services/sync-service";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/foundry-sync/api${path}`);
	const response = await syncService.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload ?? {},
	} satisfies Ctx);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
};

const seedDataset = () => {
	const suffix = crypto.randomUUID();
	const source = `ri.foundry.main.dataset.abort-source-${suffix}`;
	const output = `ri.foundry.main.dataset.abort-output-${suffix}`;
	const transactionRid = `ri.foundry.main.transaction.abort-${suffix}`;
	const timestamp = new Date().toISOString();
	for (const rid of [source, output])
		resources.push({ rid, name: rid, type: "dataset", parent: "ri.compass.main.folder.datasets", createdBy: "test", createdAt: timestamp, updatedAt: timestamp });
	for (const [rid, datasetRid] of [[`ri.foundry.main.branch.s-${suffix}`, source], [`ri.foundry.main.branch.o-${suffix}`, output]])
		branches.push({ id: "master", rid, datasetRid, parentBranchId: null, createdAt: timestamp });
	transactions.push({ rid: transactionRid, datasetRid: source, branchId: "master", type: "SNAPSHOT", status: "COMMITTED", createdAt: timestamp, committedAt: timestamp } as never);
	files.push({ datasetRid: source, branchId: "master", transactionRid, path: "data.csv", sizeBytes: 4, content: "a,b\n" } as never);
	return { source, output };
};

const abortVia = async (prefix: "/jobs" | "/runner/job") => {
	const { source, output } = seedDataset();
	const target = `/dataset/${encodeURIComponent(source)}/branch/master/target/abort-target`;
	expect((await call("PUT", `/sync2${target}/sync`, { syncSpec: { syncType: "REST" }, outputRid: output })).status).toBe(200);
	const run = call("POST", `/runner${target}/run`);
	let running: { jobRid: string; status: string } | undefined;
	for (let attempt = 0; attempt < 200 && !running; attempt++) {
		running = (await call("GET", `/runner${target}/jobs`)).data.find((job: { status: string }) => job.status === "RUNNING");
		if (!running) await new Promise((resolve) => setTimeout(resolve, 1));
	}
	expect(running).toBeDefined();
	const jobRid = running?.jobRid as string;
	expect((await call("DELETE", `${prefix}/${jobRid}`)).status).toBe(204);
	const aborted = (await call("GET", `/runner/jobs/${jobRid}`)).data;
	expect(aborted.status).toBe("ABORTED");
	expect(aborted.stopTime).not.toBe("");
	const finished = (await run).data;
	expect(finished.jobRid).toBe(jobRid);
	expect(finished.status).toBe("ABORTED");
	const persisted = (await kvGet<Array<{ jobRid: string; status: string }>>("sync-service", "jobs")) ?? [];
	expect(persisted.find((job) => job.jobRid === jobRid)?.status).toBe("ABORTED");
	expect((await call("DELETE", `${prefix}/${jobRid}`)).status).toBe(204);
	expect((await call("GET", `/runner/jobs/${jobRid}`)).data.status).toBe("ABORTED");
	const info = (await call("GET", `/sync2/output/${encodeURIComponent(output)}/info`)).data;
	expect(info.syncState.status).toBe("IDLE");
	expect(info.syncState.lastSync.status).toBe("ABORTED");
};

test("DELETE /jobs/{jobId} aborts a running sync job and persists the state", () => abortVia("/jobs"));

test("DELETE /runner/job/{jobRid} aborts a running sync job and persists the state", () => abortVia("/runner/job"));

test("aborting an unknown job is a typed 404", async () => {
	const missing = await call("DELETE", "/jobs/ri.foundry-sync.main.job.missing");
	expect(missing.status).toBe(404);
	expect(missing.data.errorName).toBe("SyncService:JobNotFound");
	expect((await call("DELETE", "/runner/job/ri.foundry-sync.main.job.missing")).status).toBe(404);
});
