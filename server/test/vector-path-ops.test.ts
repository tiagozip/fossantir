import { expect, test } from "bun:test";
import { migrate, kvGet } from "../db";

await migrate();
const {default: vector, workbookEditingBridge} = await import("../services/vector");
const call = async (method: string, path: string, body?: unknown, bridged = true) => {
 const svc = bridged ? workbookEditingBridge : vector;
 const url = new URL(`http://localhost${bridged ? "/ai-fde/api" : "/vector/api"}${path}`);
 const response = await svc.handle({req: new Request(url,{method}), url, path:url.pathname, method, body:async()=>body});
 if (!response) throw Error(`unhandled ${path}`);
 expect(response.status).toBe(200);
 return response.json();
};
const bridgeStatus = async (method: string, path: string, body: unknown) => {
 const url = new URL(`http://localhost/ai-fde/api${path}`);
 return (await workbookEditingBridge.handle({req: new Request(url,{method}), url, path:url.pathname, method, body:async()=>body}))?.status;
};
test("paths and their node order persist in workbook branch", async () => {
 const workbook = (await call("POST", "/workbooks", {name:"paths", parentFolderRid:"ri.compass.main.folder.0"}, false)).workbook.rid;
 const first = (await call("POST", `/workbooks/${workbook}/branches/master/paths`, {name:"First", nodes:["a", "c"]})).path;
 const second = (await call("POST", `/workbooks/${workbook}/branches/master/paths`, {name:"Second", nodes:[]})).path;
 expect((await call("POST", `/workbooks/${workbook}/branches/master/paths/${first.id}/addNode`, {node:"b", index:1})).path.logicNodeIds).toEqual(["a","b","c"]);
 expect((await call("POST", `/workbooks/${workbook}/branches/master/paths/${first.id}/removeNode`, {node:"a"})).path.logicNodeIds).toEqual(["b","c"]);
 expect((await call("POST", `/workbooks/${workbook}/branches/master/paths/${first.id}`, {name:"Updated", nodes:["c", "b"]})).path).toMatchObject({name:"Updated",logicNodeIds:["c","b"]});
 const rejected = await bridgeStatus("POST", `/workbooks/${workbook}/branches/master/paths-pathOrdering`, {pathOrdering:[second.id]});
 expect(rejected).toBe(400);
 await call("POST", `/workbooks/${workbook}/branches/master/paths-pathOrdering`, {pathOrdering:[second.id, first.id]});
 expect((await call("POST", `/workbooks/${workbook}/branches/master/paths-batchGet`, {})).paths.map((p: {id: string}) => p.id)).toEqual([second.id,first.id]);
 expect(JSON.stringify(await kvGet("vector-workbook", workbook))).toContain("Updated");
 const saved = await kvGet<{branches: Array<[string, {settings: {pathOrdering: string[]}}]>}>("vector-workbook", workbook);
 expect(saved?.branches.find(([name]) => name === "master")?.[1].settings.pathOrdering).toEqual([second.id, first.id]);
 await call("DELETE", `/workbooks/${workbook}/branches/master/paths/${first.id}`);
 expect((await call("POST", `/workbooks/${workbook}/branches/master/paths-batchGet`, {})).paths.map((p: {id: string}) => p.id)).toEqual([second.id]);
});
