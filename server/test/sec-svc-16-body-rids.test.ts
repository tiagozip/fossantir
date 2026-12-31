import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { call, prepareFixture } from "./sec-svc-16-helpers";

let f: Awaited<ReturnType<typeof prepareFixture>>;
beforeAll(async () => {
	f = await prepareFixture("body");
});

test("a content-type other than json cannot smuggle a cross-org rid past checkRequest", async () => {
	const jsonAttempt = await call(f.bob, "POST", "/foundry-data-proxy/api/dataproxy/query", { datasetRid: f.datasetA }, "application/json");
	expect(jsonAttempt.status).toBe(404);
	const textAttempt = await call(f.bob, "POST", "/foundry-data-proxy/api/dataproxy/query", { datasetRid: f.datasetA }, "text/plain");
	expect(textAttempt.status).toBe(404);
	expect((await textAttempt.text()).includes("hunter2")).toBe(false);
});

test("catalog batch reads refuse a foreign rid sent as text/plain", async () => {
	const res = await call(f.bob, "POST", "/foundry-catalog/api/catalog/batch/transactions2", [{ datasetRid: f.datasetA, ref: "master" }], "text/plain");
	expect(res.status).toBe(404);
});

test("a foreign org member cannot tag a dataset by switching content-type", async () => {
	const res = await call(f.bob, "POST", `/fossantir/api/tags/${f.datasetA}`, { tag: "hijacked" }, "text/plain");
	expect(res.status).toBe(404);
	expect(resources.some((r) => r.rid === f.datasetA)).toBe(true);
});

test("the owner is still served with any content-type", async () => {
	const res = await call(f.alice, "POST", "/foundry-catalog/api/catalog/batch/transactions2", [{ datasetRid: f.datasetA, ref: "master" }], "text/plain");
	expect(res.status).toBe(200);
});
