import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import { getFunctionRecord } from "../services/function-registry";

beforeAll(async () => { await loadServices(); });
const call = async (path: string, input: unknown) => {
 const url = new URL(`http://localhost${path}`);
 const response = await dispatch(new Request(url, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(input)}), url, url.pathname);
 expect(response?.status).toBe(200);
 return response?.json();
};
test("pending spec batches resolve only requested pending versions", async () => {
 const rid = "ri.function-registry.main.function.sum-order-amounts";
 const entry = {functionRid: rid, version: "1.2.0-rc1"};
 const response = await call("/ai-fde/api/functions/pending/specs/batch", {entries: [entry, {functionRid: rid, version: "1.0.0"}, {functionRid: "missing", version: "1"}]});
 expect(response.entries[0].result.pending.spec.inputs[0].name).toBe("amounts");
 expect(response.entries.slice(1).map((entry: {result: {type: string}}) => entry.result.type)).toEqual(["notFound", "notFound"]);
 const record = getFunctionRecord(rid);
 if (!record?.pendingSpecs) throw new Error("Missing pending specs");
 const newSpec = {...record.pendingSpecs[0], version: "2.0.0-rc1", inputs: [{name: "newInput", required: true}]};
 record.pendingSpecs.push(newSpec);
 const changed = await call("/ai-fde/api/functions/pending/specs/batch", {entries: [{functionRid: rid, version: "2.0.0-rc1"}]});
 expect(changed.entries[0].result.pending.spec).toEqual(newSpec);
 expect((await call("/ai-fde/api/functions/pending/specs/batch", {entries: []})).entries).toEqual([]);
 record.pendingSpecs.pop();
});
