import { expect, test } from "bun:test";
import { migrate } from "../db";
import type { Ctx } from "../router";

await migrate();
const vector = (await import("../services/vector")).default;
const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost/vector/api${path}`);
 const response = await vector.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body } as Ctx);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return response;
};

test("logic and display node edits are reflected by branch reads", async () => {
 const created = await (await call("POST", "/workbooks", {name: "nodes", parentFolderRid: "ri.compass.main.folder.0"})).json();
 const base = `/workbooks/${created.workbook.rid}/branches/master`;
 const made = await (await call("POST", `${base}/logicNodes`, {spec: {type: "code", code: {code: "one"}}, inputs: [], outputAlias: "old"})).json();
 const id = made.logicNode.id;
 const status = await (await call("POST", `${base}/logicNodes-jobSpecUpdateStatus`, {nodeIdsFilter: [id, "missing"]})).json();
 expect(status.status).toEqual({[id]: {type: "succeeded", succeeded: {}}});
 const updated = await (await call("PUT", `${base}/logicNodes/${id}`, {spec: {type: "code", code: {code: "two"}}, inputs: [], outputAlias: "new"})).json();
 expect(updated.logicNode.outputAlias).toBe("new");
 expect((await call("PUT", `${base}/displayNodes/${id}/displayOptions`, {position: {x: 8, y: 9}})).status).toBe(200);
 expect((await call("PUT", `${base}/displayNodes/${id}/percents`, {dataNodePercent: 25, logicNodePercent: 75})).status).toBe(200);
 expect((await call("PUT", `${base}/displayNodes/${id}/show-descriptions`, false)).status).toBe(200);
 const displays = await (await call("POST", `${base}/displayNodes-batchGet`, {})).json();
 expect(displays.displayNodes[0].options).toMatchObject({position: {x: 8, y: 9}});
 expect(displays.displayNodes[0].displaySpec.collapsed.dataNode).toEqual({dataNodeId: `${id}-data`, percent: 25, showDescription: false});
 expect((await call("DELETE", `${base}/logicNodes/${id}`)).status).toBe(204);
 expect((await (await call("POST", `${base}/logicNodes-batchGet`, {})).json()).nodes).toEqual([]);
});
