import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import type { Ctx } from "../router";

await migrate();
const vector = (await import("../services/vector")).default;

const previewOperation = "/workbooks/{workbookRid}/branches/{branch}/dataNodes/{nodeId}/shouldPreview";

const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost/vector/api${path}`);
 const response = await vector.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body } as Ctx);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return response;
};

test("data node flags persist independently and accept boolean client bodies", async () => {
 const created = await (await call("POST", "/workbooks", { name: "flags", parentFolderRid: "ri.compass.main.folder.0" })).json();
 const base = `/workbooks/${created.workbook.rid}/branches/master`;
 const node = await (await call("POST", `${base}/logicNodes`, {spec: {type: "code"}, inputs: []})).json();
 const id = node.dataNode.id;
 for (const key of ["shouldCache", "shouldRowCount", "shouldSever", "shouldPreview"]) {
   expect((await call("POST", `${base}/dataNodes/${id}/${key}`, true)).status).toBe(204);
 }
 const result = await (await call("POST", `${base}/dataNodes-batchGet`, {nodeIds: [id]})).json();
 expect(result.nodes[0].info).toMatchObject({shouldCache: true, shouldRowCount: true, shouldSever: true, shouldPreview: true});
 const previewPath = previewOperation.replace("{workbookRid}", created.workbook.rid).replace("{branch}", "master").replace("{nodeId}", id);
 const stored = await kvGet<{ branches: [string, { dataNodes: [string, { info: { shouldPreview: boolean } }][] }][] }>("vector-workbook", created.workbook.rid);
 expect(stored?.branches[0][1].dataNodes.find(([nodeId]) => nodeId === id)?.[1].info.shouldPreview).toBe(true);
 expect((await call("POST", previewPath, false)).status).toBe(204);
 expect((await call("POST", previewPath, "true")).status).toBe(400);
 expect((await call("POST", `${base}/dataNodes/${id}/shouldCache`, false)).status).toBe(204);
 const again = await (await call("POST", `${base}/dataNodes-batchGet`, {nodeIds: [id]})).json();
 expect(again.nodes[0].info).toMatchObject({shouldCache: false, shouldRowCount: true, shouldSever: true, shouldPreview: false});
 const persisted = await kvGet<typeof stored>("vector-workbook", created.workbook.rid);
 expect(persisted?.branches[0][1].dataNodes.find(([nodeId]) => nodeId === id)?.[1].info.shouldPreview).toBe(false);
});
