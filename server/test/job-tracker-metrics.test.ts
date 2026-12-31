import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { buildRuns, saveBuildRuns } from "../lib/build-runs";
import { me } from "../lib/store";
import { runs } from "../services/job-tracker";

beforeAll(async () => { await loadServices(); });

const call = async (body: unknown) => {
 const path = "/job-tracker/api/metrics/builds";
 const url = new URL(path, "http://localhost");
 const response = await dispatch(new Request(url, { method: "POST", body: JSON.stringify(body) }), url, path);
 if (!response) throw new Error("unhandled metrics");
 expect(response.status).toBe(200);
 return response.json();
};

test("build metrics count real runs and honor dataset, build and status filters", async () => {
 const run = runs()[0];
 expect(run).toBeDefined();
 const result = await call({ buildFilter: { datasetRids: [run.datasetRid] }, bucket: { type: "outputDatasetBucket", outputDatasetBucket: {} } });
 expect(result.stats[run.datasetRid].total).toBe(runs().filter((item) => item.datasetRid === run.datasetRid).length);
 expect((await call({ buildFilter: { buildIds: [run.buildId] }, bucket: { type: "statusBucket" } })).stats).toEqual({ [run.status]: { total: 1 } });
 const filter = { buildIds: [run.buildId] };
 const or = { filters: [filter, { datasetRids: ["missing"] }, filter] };
 expect((await call({ buildFilter: { or }, bucket: { type: "statusBucket" } })).stats).toEqual({ [run.status]: { total: 1 } });
 expect((await call({ buildFilter: { datasetRids: ["missing"] } })).stats).toEqual({});
 expect((await call({ buildFilter: { type: "or", or: { filters: [] } } })).stats).toEqual({});
});

test("metrics reflect persisted build status transitions and repository branch isolation", async () => {
 const buildRid = `ri.foundry.main.build.${crypto.randomUUID()}`;
 const datasetRid = runs()[0].datasetRid;
 const run = { buildRid, jobRid: `${buildRid}-job`, datasetRid, branch: "metrics-test", status: "RUNNING" as const, startedAt: new Date().toISOString(), finishedAt: "" };
 buildRuns.push(run);
 await saveBuildRuns();
 const request = { buildFilter: { buildIds: [buildRid], branchIds: [run.branch] }, bucket: { type: "statusBucket" } };
 try {
  expect((await call(request)).stats).toEqual({ RUNNING: { total: 1 } });
  for (const exclusion of [{ excludedBranchIds: [run.branch] }, { excludedUserIds: [me.id] }]) {
   expect((await call({ ...request, buildFilter: { ...request.buildFilter, ...exclusion } })).stats).toEqual({});
  }
  expect((await call({ ...request, buildFilter: { ...request.buildFilter, excludedBranchIds: ["other"] } })).stats).toEqual({ RUNNING: { total: 1 } });
  const index = buildRuns.findIndex((item) => item.buildRid === buildRid);
  buildRuns[index] = { ...run, status: "FAILED", finishedAt: new Date().toISOString() };
  await saveBuildRuns();
  expect((await call(request)).stats).toEqual({ FAILED: { total: 1 } });
  expect((await call({ ...request, buildFilter: { ...request.buildFilter, buildStatuses: ["SUCCEEDED"] } })).stats).toEqual({});
  expect((await call({ ...request, buildFilter: { ...request.buildFilter, branchIds: ["other"] } })).stats).toEqual({});
 } finally {
  buildRuns.splice(buildRuns.findIndex((item) => item.buildRid === buildRid), 1);
  await saveBuildRuns();
 }
 expect((await call(request)).stats).toEqual({});
});
