import { expect, test } from "bun:test";
import { migrate, kvSet, pg } from "../db";
import type { Ctx } from "../router";

await migrate();
const worker = (await import("../services/transforms-worker")).default;
const call = async (path: string) => {
 const url = new URL(`http://localhost/transforms-worker/api${path}`);
 const response = await worker.handle({method: "GET", path: url.pathname, url, req: new Request(url), body: async () => ({})} as Ctx);
 expect(response?.status).toBe(200);
 return response?.json();
};

test("resource constraints mode is read from persisted worker settings", async () => {
 try {
  await kvSet("transforms-worker", "resource-constraints-mode", "DISABLED");
  expect(await call("/job-status/resource-constraints-mode")).toBe("DISABLED");
 } finally {
  await pg`delete from kv where namespace = 'transforms-worker' and key = 'resource-constraints-mode'`;
 }
 expect(await call("/job-status/resource-constraints-mode")).toBe("RESOURCE_QUEUES");
});

test("module version selection reads the configured version registry", async () => {
 try {
  await kvSet("transforms-worker", "module-versions", {"spark-module": ["4.0.0"], custom: ["3.1.0", "3.0.0"]});
  expect(await call("/adjudication-info/module-versions/custom")).toEqual({moduleType: "custom", defaultVersion: "3.1.0", latestVersion: "3.1.0", runnableVersions: ["3.1.0", "3.0.0"]});
 } finally {
  await pg`delete from kv where namespace = 'transforms-worker' and key = 'module-versions'`;
 }
});
