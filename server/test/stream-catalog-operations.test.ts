import { expect, test } from "bun:test";
import { resources } from "../lib/store";
import { flushStreams, reloadStreams } from "../lib/streams";
import catalog from "../services/foundry-stream-catalog";

const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost/stream-catalog/api${path}`);
 const res = await catalog.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body });
 if (!res) throw new Error(`unhandled ${method} ${path}`);
 return res;
};

const dataset = () => {
 const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const now = new Date().toISOString();
 resources.push({ rid, name: rid, type: "dataset", parent: "ri.compass.main.folder.datasets", createdBy: "test", createdAt: now, updatedAt: now } as (typeof resources)[number]);
 return rid;
};

test("catalog lifecycle persists views, settings and provenance across reload", async () => {
 const rid = dataset();
 const first = await (await call("POST", "/catalog/streams", { datasetRid: rid, settings: { partitions: 2 } })).json();
 const secondRid = dataset();
 const second = await (await call("POST", "/catalog/streams2", { datasetRid: secondRid })).json();
 expect(second.viewRid).not.toBe(first.viewRid);
 const old = `/catalog/streams/views/${first.viewRid}`;
 expect((await (await call("GET", `/catalog/streams/views/${first.viewRid}`)).json()).datasetRid).toBe(rid);
 expect(await (await call("GET", `/catalog/streams/views/${first.viewRid}/logicalMapping`)).json()).toEqual({ 0: `fossantir.${first.viewRid}`, 1: `fossantir.${first.viewRid}` });
 expect(await (await call("GET", `/catalog/streams/${rid}/branches/master/views/${first.viewRid}/logicalMapping`)).json()).toEqual(await (await call("GET", `${old}/logicalMapping`)).json());
 expect((await (await call("GET", `/catalog/streams/${rid}/branches/master/views/${first.viewRid}/storage`)).json()).storageLocation.partitions).toBe(2);
 expect((await (await call("GET", `/catalog/streams/${rid}/branches/master/views/latest/storage`)).json()).storageLocation.viewRid).toBe(first.viewRid);
 expect((await (await call("GET", `/catalog/streams/${rid}/branches/master/views/latest/readBundle`)).json()).endOffsets).toEqual({ 0: 0, 1: 0 });
 expect((await call("PUT", `/catalog/streams/views/${first.viewRid}`, { retention: { maxRecords: 12 } })).status).toBe(204);
 expect((await call("POST", `/catalog/streams/views/${first.viewRid}/provenance/v2`, { source: "test" })).status).toBe(204);
 expect((await call("POST", `/catalog/stream/views/${first.viewRid}/active/false`)).status).toBe(204);
 expect((await call("POST", `/catalog/streams/${rid}/branches/master/archive`, { interval: 5 })).status).toBe(204);
 expect((await call("PUT", `/catalog/streams/${rid}/branches/master/views/latest/archive`, { interval: 7 })).status).toBe(204);
 await flushStreams();
 await reloadStreams();
 const restored = await (await call("GET", old)).json();
 expect(restored.isActive).toBe(false);
 expect(restored.settings.retention.maxRecords).toBe(12);
 expect(restored.provenance).toEqual({ source: "test" });
 expect(restored.archivingSchedule).toEqual({ interval: 7 });
 const newer = await (await call("POST", `/catalog/streams/${rid}/branches/master/views`, { settings: { partitions: 1 } })).json();
 expect(newer.viewRid).not.toBe(first.viewRid);
 const branch2 = await (await call("POST", `/catalog/streams/${rid}/branches/dev`, {})).json();
 const branch3 = await (await call("POST", `/catalog/streams3/${rid}/branches/other`, {})).json();
 const view3 = await (await call("POST", `/catalog/streams3/${rid}/branches/other/views`, {})).json();
 expect(branch2.branch).toBe("dev");
 expect(view3.viewRid).not.toBe(branch3.viewRid);
 const bulk = await (await call("POST", "/catalog/streams/bulk/views/latest", { requests: [{ datasetRid: rid, branch: "master" }, { datasetRid: rid, branch: "other" }, { datasetRid: "missing" }] })).json();
 expect(bulk.values.map((v: { viewRid: string }) => v.viewRid)).toEqual([newer.viewRid, view3.viewRid]);
 expect((await call("DELETE", `/catalog/streams/${rid}`)).status).toBe(204);
 expect((await call("GET", old)).status).toBe(404);
 await flushStreams();
 await reloadStreams();
 expect((await call("GET", old)).status).toBe(404);
 expect((await call("GET", `/catalog/streams/views/${second.viewRid}`)).status).toBe(200);
});
