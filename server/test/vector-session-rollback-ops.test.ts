import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();
const call = async (method: string, path: string, body?: unknown) => {
 const url = new URL(`http://localhost/vector/api${path}`);
 const response = await dispatch(new Request(url, {
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
 }), url, url.pathname);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 return response;
};

test("pin and unpin a session per workbook branch", async () => {
 const created = await (await call("POST", "/workbooks", {name: "rollback", parentFolderRid: "ri.compass.main.folder.0"})).json();
 const rid = created.workbook.rid;
 expect((await call("POST", "/sessions/workbooks/missing/branches/master/pinSession", {pinnedSessionRid: "any"})).status).toBe(404);
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/missing/pinSession`, {pinnedSessionRid: "any"})).status).toBe(404);
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/master/pinSession`, {pinnedSessionRid: ""})).status).toBe(400);
 expect((await call("DELETE", "/sessions/workbooks/missing/branches/master/unpinSession")).status).toBe(404);
 expect((await call("DELETE", `/sessions/workbooks/${rid}/branches/missing/unpinSession`)).status).toBe(404);
 expect(await (await call("GET", `/sessions/workbooks/${rid}/branches/master/getPinnedSession`)).json()).toEqual({});
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/master/pinSession`, {pinnedSessionRid: "missing"})).status).toBe(404);
 const session = await (await call("POST", `/workbooks/${created.workbook.rid}/branches/master/pingSession`)).json();
 const pinned = await call("POST", `/sessions/workbooks/${rid}/branches/master/pinSession`, {pinnedSessionRid: session.sparkModuleRid});
 expect(pinned.status).toBe(200);
 expect(await pinned.json()).toMatchObject({rollbackSession: {sessionRid: session.sparkModuleRid}});
 expect((await call("POST", `/workbooks/${rid}/branches`, {name: "other", fromBranchName: "master"})).status).toBe(200);
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/other/pinSession`, {pinnedSessionRid: session.sparkModuleRid})).status).toBe(404);
 expect(await (await call("GET", `/sessions/workbooks/${rid}/branches/other/getPinnedSession`)).json()).toEqual({});
 const otherSession = await (await call("POST", `/workbooks/${rid}/branches/other/pingSession`)).json();
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/other/pinSession`, {pinnedSessionRid: otherSession.sparkModuleRid})).status).toBe(200);
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/master/pinSession`, {pinnedSessionRid: otherSession.sparkModuleRid})).status).toBe(404);
 expect(await (await call("GET", `/sessions/workbooks/${rid}/branches/master/getPinnedSession`)).json()).toMatchObject({rollbackSession: {sessionRid: session.sparkModuleRid}});
 const stored = await kvGet<{ branches: [string, { settings: { pinnedSessionRid?: string } }][] }>("vector-workbook", created.workbook.rid);
 expect(stored?.branches.find(([name]) => name === "master")?.[1].settings.pinnedSessionRid).toBe(session.sparkModuleRid);
 expect((await call("DELETE", `/sessions/workbooks/${rid}/branches/master/unpinSession`)).status).toBe(204);
 expect(await (await call("GET", `/sessions/workbooks/${rid}/branches/master/getPinnedSession`)).json()).toEqual({});
 const cleared = await kvGet<{ branches: [string, { settings: { pinnedSessionRid?: string } }][] }>("vector-workbook", created.workbook.rid);
 expect(cleared?.branches.find(([name]) => name === "master")?.[1].settings.pinnedSessionRid).toBeUndefined();
 expect(cleared?.branches.find(([name]) => name === "other")?.[1].settings.pinnedSessionRid).toBe(otherSession.sparkModuleRid);
 expect(await (await call("GET", `/sessions/workbooks/${rid}/branches/other/getPinnedSession`)).json()).toMatchObject({rollbackSession: {sessionRid: otherSession.sparkModuleRid}});
});
