import { afterAll, beforeAll, expect, test } from "bun:test";
import { buildRuns } from "../lib/build-runs";
import { flush, transactions } from "../lib/store";
import { loadServices } from "../router";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("history");
const { owner, other, call, suffix } = fixture;
const dataset = fixture.resource("dataset", "history", fixture.project("history", owner), owner.id);
const txnRid = `ri.foundry-catalog.main.transaction.${suffix}`;
const uploadRid = `ri.foundry-catalog.main.transaction.upload-${suffix}`;
const succeeded = `ri.foundry.main.build.ok-${suffix}`;
const failed = `ri.foundry.main.build.failed-${suffix}`;

beforeAll(async () => {
	await loadServices();
	for (const [rid, hour] of [[uploadRid, "01"], [txnRid, "02"]])
		transactions.push({ rid, datasetRid: dataset, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: `2026-03-01T${hour}:00:00.000Z`, closedAt: `2026-03-01T${hour}:00:09.000Z` });
	const run = (buildRid: string, hour: string) => ({ buildRid, jobRid: buildRid.replace(".build.", ".job."), datasetRid: dataset, branch: "master", startedAt: `2026-03-01T${hour}:00:00.000Z`, finishedAt: `2026-03-01T${hour}:00:09.000Z` });
	buildRuns.push({ ...run(succeeded, "02"), status: "SUCCEEDED", transactionRid: txnRid });
	buildRuns.push({ ...run(failed, "03"), status: "FAILED" });
	await flush();
});

afterAll(() => {
	for (const rid of [succeeded, failed]) buildRuns.splice(buildRuns.findIndex((run) => run.buildRid === rid), 1);
	for (const rid of [txnRid, uploadRid]) transactions.splice(transactions.findIndex((item) => item.rid === rid), 1);
	fixture.cleanup();
});

const post = (user: typeof owner, route: string, payload: Record<string, unknown>) => call(user, "POST", `/monocle/api/transaction/${route}`, { branch: "master", ...payload });

test("dataset history carries the build and job that wrote each transaction", async () => {
	const { status, data } = await post(owner, "history", { rid: dataset, pageSize: 20 });
	expect(status).toBe(200);
	const [built, uploaded] = data.history.map((item: { dataChange: unknown }) => item.dataChange);
	expect(built.securedTransaction.rid).toBe(txnRid);
	expect(built.buildInfo).toMatchObject({ buildId: succeeded, buildStatus: "SUCCEEDED", numJobs: 1, job: { jobId: succeeded.replace(".build.", ".job."), jobStatus: "SUCCEEDED", buildId: succeeded, submittedTime: "2026-03-01T02:00:00.000Z" } });
	expect(built.buildInfo.job.outputDatasets[0].datasetRid).toBe(dataset);
	expect(uploaded.securedTransaction.rid).toBe(uploadRid);
	expect(uploaded.buildInfo).toBeNull();
});

test("history does not name the reader as the author of a transaction", async () => {
	const { data } = await post(owner, "history", { rid: dataset });
	expect(JSON.stringify(data)).not.toContain(owner.id);
	const single = await post(owner, "history-for-txn", { datasetRid: dataset, txnRid: uploadRid });
	expect(JSON.stringify(single.data)).not.toContain(owner.id);
});

test("the job filter lists builds by status, including builds without a transaction", async () => {
	const failures = await post(owner, "history/job", { rid: dataset, jobFilter: ["FAILED"] });
	expect(failures.data.history).toHaveLength(1);
	expect(failures.data.history[0].type).toBe("dataChange");
	expect(failures.data.history[0].dataChange.securedTransaction).toBeNull();
	expect(failures.data.history[0].dataChange.buildInfo.buildId).toBe(failed);
	const both = await post(owner, "history/job", { rid: dataset, jobFilter: ["FAILED", "SUCCEEDED"], pageSize: 1 });
	expect(both.data.history[0].dataChange.buildInfo.buildId).toBe(failed);
	const next = await post(owner, "history/job", { rid: dataset, jobFilter: ["FAILED", "SUCCEEDED"], pageSize: 1, pageToken: both.data.pageToken });
	expect(next.data.history[0].dataChange.securedTransaction.rid).toBe(txnRid);
	expect(next.data.pageToken).toBeNull();
	expect((await post(owner, "history/job", { rid: dataset, jobFilter: ["CANCELED"] })).data.history).toEqual([]);
});

test("a single build resolves to a data change with a job", async () => {
	const byBuild = await post(owner, "history-for-build", { datasetRid: dataset, buildRid: failed });
	expect(byBuild.data.type).toBe("dataChange");
	expect(byBuild.data.dataChange.securedTransaction).toBeNull();
	expect(byBuild.data.dataChange.buildInfo.job.outputDatasets).toHaveLength(1);
	const byTxn = await post(owner, "history-for-txn", { datasetRid: dataset, txnRid });
	expect(byTxn.data.dataChange.buildInfo.buildId).toBe(succeeded);
});

test("a user without a role on the dataset is refused", async () => {
	expect((await post(other, "history", { rid: dataset })).status).toBe(403);
	expect((await post(other, "history/job", { rid: dataset, jobFilter: ["FAILED"] })).status).toBe(403);
	expect((await post(other, "history-for-build", { datasetRid: dataset, buildRid: failed })).status).toBe(403);
	expect((await post(other, "history-for-txn", { datasetRid: dataset, txnRid })).status).toBe(403);
});
