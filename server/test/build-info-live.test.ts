import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, method = "GET", payload?: unknown, expectedStatus = 200) => {
 const url = new URL(`http://localhost/build2/api${path}`);
 const req = new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: payload === undefined ? undefined : JSON.stringify(payload),
 });
 const response = await dispatch(req, url, url.pathname);
 if (!response) throw new Error(`unhandled ${path}`);
 expect(response.status).toBe(expectedStatus);
 return response.json();
};

test("build info versions read persisted job and build results and filter missing jobs", async () => {
 const dataset = resources.find(r => r.type === "dataset");
 expect(dataset).toBeDefined();
 expect(await call("/info/jobs/missing/can-view-report")).toBe(false);
 expect(await call("/info/jobs3/missing/runs")).toEqual([]);
 const submitted = await call("/manager/submitBuild", "POST", { datasetRid: dataset?.rid, force: true });
 const build = await call(`/info/builds2/${submitted.buildRid}`);
 expect(build.datasetRids).toEqual([dataset?.rid]);
 const jobRid = build.jobRids[0];
 expect(await call(`/info/jobs/${jobRid}/can-view-report`)).toBe(true);
 const runs = await call(`/info/jobs3/${jobRid}/runs`);
 expect(runs).toHaveLength(1);
 expect(runs[0]).toMatchObject({ jobRid, buildRid: submitted.buildRid, datasetRid: dataset?.rid, status: build.status });
 for (const path of ["/info/jobs", "/info/jobs2", "/info/jobs4"]) {
  const result = await call(path, "POST", [jobRid, "missing"]);
  expect(Object.keys(result)).toEqual([jobRid]);
  expect(result[jobRid].buildRid).toBe(submitted.buildRid);
  expect(result[jobRid].datasetRid).toBe(dataset?.rid);
  expect(await call(path, "POST", ["missing"])).toEqual({});
 }
 for (const path of [`/info/jobs/${jobRid}`, `/info/jobs2/${jobRid}`]) {
  const report = await call(path);
  expect(report.jobRid).toBe(jobRid);
  expect(report.status).toBe(build.status);
  expect(report.datasetRid).toBe(dataset?.rid);
 }
 const second = await call("/manager/submitBuild", "POST", { datasetRid: dataset?.rid, force: true });
 const secondBuild = await call(`/info/builds2/${second.buildRid}`);
 const secondJobRid = secondBuild.jobRids[0];
 expect((await call(`/info/jobs2/${secondJobRid}`)).buildRid).toBe(second.buildRid);
 expect((await call(`/info/jobs2/${jobRid}`)).buildRid).not.toBe(second.buildRid);
 expect(await call("/info/jobs4", "POST", [secondJobRid, jobRid, "missing"])).toMatchObject({
  [jobRid]: { buildRid: submitted.buildRid },
  [secondJobRid]: { buildRid: second.buildRid },
 });
 expect(await call("/info/jobs2", "POST", { jobRids: [jobRid, "missing"] })).toMatchObject({
  [jobRid]: { buildRid: submitted.buildRid },
 });
 expect(await call("/info/jobs2/missing", "GET", undefined, 404)).toMatchObject({ errorCode: "NOT_FOUND" });
});
