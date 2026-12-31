import { expect, test } from "bun:test";
import { migrate, kvGet } from "../db";

await migrate();
const {default: vector, workbookEditingBridge} = await import("../services/vector");
const call = async (method: string, path: string, body?: unknown, bridged = true) => {
 const svc = bridged ? workbookEditingBridge : vector;
 const url = new URL(`http://localhost${bridged ? "/ai-fde/api" : "/vector/api"}${path}`);
 const response = await svc.handle({req: new Request(url,{method}), url, path:url.pathname, method, body:async()=>body});
 if (!response) throw Error(`unhandled ${path}`);
 return response;
};
test("parameters persist in branch details, update, report usages and delete", async () => {
 const workbook = (await (await call("POST", "/workbooks", {name:"parameters", parentFolderRid:"ri.compass.main.folder.0"}, false)).json()).workbook.rid;
 const branchPath = `/workbooks/${workbook}/branches/master`;
 const param = {id: crypto.randomUUID(), name:"threshold", type:"integer", value:5};
 const created = await call("POST", `/workbooks/${workbook}/branches/master/parameters`, {parameter:param});
 expect(created.status).toBe(200);
 expect(await created.json()).toEqual({parameter:param});
 expect((await call("POST", `/workbooks/${workbook}/branches`, {name:"experiment"}, false)).status).toBe(200);
 const itemPath = `/workbooks/${workbook}/branches/master/parameters/${param.id}`;
 const updated = {...param, value:7};
 expect((await (await call("POST", itemPath, {parameter:updated})).json()).parameter).toEqual(updated);
 expect((await (await call("GET", itemPath)).json()).tableUsages).toEqual([]);
 const node = (await (await call("POST", `${branchPath}/logicNodes`, {spec:{type:"code",parameterId:param.id},inputs:[]}, false)).json()).logicNode;
 expect((await (await call("GET", itemPath)).json()).tableUsages).toEqual([{logicNodeId:node.id}]);
 const detail = (await (await call("GET", branchPath, undefined, false)).json()).decoratedBranchDetail.detail;
 expect(detail.parameters).toEqual([updated]);
 expect((await (await call("GET", `/workbooks/${workbook}/branches/experiment`, undefined, false)).json()).decoratedBranchDetail.detail.parameters).toEqual([{...param, value:5}]);
 const persistedParameters = async () => {
  const saved = await kvGet<{branches: Array<[string, {settings: {parameters: unknown[]}}]>}>("vector-workbook", workbook);
  return saved?.branches.find(([name]) => name === "master")?.[1].settings.parameters;
 };
 expect(await persistedParameters()).toEqual([updated]);
 expect((await call("DELETE", itemPath)).status).toBe(200);
 expect((await call("GET", itemPath)).status).toBe(404);
 expect(await persistedParameters()).toEqual([]);
});
