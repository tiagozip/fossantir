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

test("session history follows branch, profile and session lifecycle", async () => {
 const profile = await (await call("POST", "/profiles", { name: "profile" })).json();
 const other = await (await call("POST", "/profiles", { name: "other" })).json();
 const workbook = await (await call("POST", "/workbooks", { name: "history", parentFolderRid: "ri.compass.main.folder.0" })).json();
 const rid = workbook.workbook.rid;
 const branch = `/workbooks/${rid}/branches/master`;
 const history = `/sessions/workbooks/${rid}/branches/master`;
 await call("POST", `${branch}/profile`, { profileRid: profile.rid });
 const pings = await Promise.all([call("POST", `${branch}/pingSession`), call("POST", `${branch}/pingSession`)]);
 const first = await pings[0].json();
 expect((await pings[1].json()).sparkModuleRid).toBe(first.sparkModuleRid);
 expect((await (await call("POST", `${branch}/pingSession`)).json()).sparkModuleRid).toBe(first.sparkModuleRid);
 await call("POST", `${branch}/invalidateSparkModule`);
 const second = await (await call("POST", `${branch}/pingSession`)).json();
 expect(second.sparkModuleRid).not.toBe(first.sparkModuleRid);
 const page = await (await call("POST", `${history}?pageSize=1`, {})).json();
 expect(page.workbookBranchSessions).toHaveLength(1);
 expect(page.nextPageToken).toBe("1");
 const next = await (await call("POST", `${history}?pageSize=1`, { nextPageToken: page.nextPageToken })).json();
 expect(new Set([page.workbookBranchSessions[0].sessionRid, next.workbookBranchSessions[0].sessionRid])).toEqual(new Set([first.sparkModuleRid, second.sparkModuleRid]));
 expect(next.nextPageToken).toBeNull();
 const found = await (await call("GET", `/sessions/workbooks/${rid}/branches/master/session/${first.sparkModuleRid}`)).json();
 expect(found.session).toMatchObject({ sessionRid: first.sparkModuleRid, workbookRid: rid, profileRid: profile.rid, branch: "master" });
 expect(await kvGet("vector:sessions", first.sparkModuleRid)).toEqual(found.session);
 const profilePage = await (await call("POST", `/sessions/profiles/${profile.rid}?pageSize=1`, {})).json();
 expect(profilePage.profileSessions).toHaveLength(1);
 const profileNext = await (await call("POST", `/sessions/profiles/${profile.rid}?pageSize=1`, { nextPageToken: profilePage.nextPageToken })).json();
 expect(profileNext.profileSessions).toHaveLength(1);
 expect(profileNext.profileSessions[0].sessionRid).not.toBe(profilePage.profileSessions[0].sessionRid);
 expect(profileNext.nextPageToken).toBeNull();
 expect((await call("GET", `${history}/session/missing`)).status).toBe(404);
 expect((await call("POST", `/workbooks/${rid}/branches`, {name: "copy", fromBranchName: "master"})).status).toBe(200);
 const copy = `/workbooks/${rid}/branches/copy`;
 const copySession = await (await call("POST", `${copy}/pingSession`)).json();
 expect(copySession.sparkModuleRid).not.toBe(first.sparkModuleRid);
 expect(copySession.sparkModuleRid).not.toBe(second.sparkModuleRid);
 expect((await call("GET", `/sessions/workbooks/${rid}/branches/copy/session/${first.sparkModuleRid}`)).status).toBe(404);
 const byProfile = await (await call("POST", `/sessions/profiles/${profile.rid}`, {})).json();
 expect(byProfile.profileSessions).toHaveLength(3);
 expect(await (await call("POST", `/sessions/profiles/${other.rid}`, {})).json()).toEqual({ profileSessions: [], nextPageToken: null });
 expect((await call("POST", "/sessions/profiles/missing", {})).status).toBe(404);
 expect((await call("POST", "/sessions/workbooks/missing/branches/master", {})).status).toBe(404);
 expect((await call("POST", `/sessions/workbooks/${rid}/branches/missing`, {})).status).toBe(404);
 expect((await call("GET", "/sessions/workbooks/missing/branches/master/session/any")).status).toBe(404);
 expect((await call("GET", `/sessions/workbooks/${rid}/branches/missing/session/any`)).status).toBe(404);
 await call("POST", `${branch}/profile`, { profileRid: other.rid });
 const third = await (await call("POST", `${branch}/pingSession`)).json();
 expect(third.sparkModuleRid).not.toBe(second.sparkModuleRid);
 expect((await (await call("POST", `/sessions/profiles/${other.rid}`, {})).json()).profileSessions).toHaveLength(1);
 expect((await call("POST", `${history}?pageSize=0`, {})).status).toBe(400);
 for (const nextPageToken of [true, -1, " ", "1.5", {}, []]) {
  expect((await call("POST", `${history}`, { nextPageToken })).status).toBe(400);
  expect((await call("POST", `/sessions/profiles/${profile.rid}`, { nextPageToken })).status).toBe(400);
 }
 expect((await (await call("POST", `${history}`, { nextPageToken: "0" })).json()).workbookBranchSessions).toHaveLength(3);
});
