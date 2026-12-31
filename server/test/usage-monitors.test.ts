import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { editEnrollments, readEnrollments } from "../lib/enrollment-store";
import { enrollmentRid as defaultEnrollment } from "../lib/workspace-settings-store";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const register = async () => {
 const rid = `enrollment-${crypto.randomUUID()}`;
 const template = (await readEnrollments()).enrollments[defaultEnrollment];
 await editEnrollments(async (state) => {
  state.enrollments[rid] = { ...template, rid, enrollmentRid: rid };
  return true;
 });
 return rid;
};

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost/usage-aggregator/api${path}`);
 const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
 const response = await dispatch(req, url, url.pathname);
 expect(response).toBeDefined();
 return response as Response;
};

test("enrollment monitors support scoped listing, editing, persistent event history and deletion", async () => {
 const enrollmentRid = await register();
 const base = `/monitor/enrollment/${enrollmentRid}`;
 const create = `/monitor/enrollment/${enrollmentRid}/create`;
 const first = await (await call("POST", create, { name: "Storage", scope: { projectRid: "project-a", metric: "storage" }, threshold: 10 })).json();
 const second = await (await call("POST", create, { name: "Compute", resourceRid: "project-b", threshold: 20 })).json();
 const monitor = `/monitor/enrollment/${enrollmentRid}/monitor/${first.id}`;
 expect((await (await call("GET", base)).json()).monitors).toHaveLength(2);
 expect((await call("GET", "/monitor/enrollment/other")).status).toBe(403);
 expect((await (await call("POST", base, { scope: { metric: "storage", projectRid: "project-a" } })).json()).monitors).toEqual([first]);
 expect((await (await call("POST", base, { resourceRid: "project-b" })).json()).monitors).toEqual([second]);
 expect((await (await call("POST", base, { scope: { projectRid: "project-a", metric: "compute" } })).json()).monitors).toEqual([]);
 expect((await (await call("GET", monitor)).json()).threshold).toBe(10);
 const edited = await call("POST", `/monitor/enrollment/${enrollmentRid}/monitor/${first.id}/edit`, { threshold: 15 });
 expect(edited.status).toBe(200);
 expect(await edited.json()).toMatchObject({ id: first.id, threshold: 15 });
 expect((await (await call("GET", monitor)).json()).threshold).toBe(15);
 expect((await (await call("GET", `/monitor/enrollment/${enrollmentRid}/monitor/${first.id}/events`)).json()).events.map((event: { type: string }) => event.type)).toEqual(["CREATED", "EDITED"]);
 expect((await call("GET", `/monitor/enrollment/other/monitor/${first.id}`)).status).toBe(403);
 expect((await call("DELETE", `/monitor/enrollment/${enrollmentRid}/monitor/${first.id}/delete`)).status).toBe(204);
 expect((await (await call("GET", base)).json()).monitors).toEqual([second]);
 expect((await call("GET", monitor)).status).toBe(404);
 expect(await kvGet("usage-monitors", enrollmentRid)).toEqual([second]);
 expect((await (await call("GET", `/monitor/enrollment/${enrollmentRid}/monitor/${second.id}/events`)).json()).events.map((event: { type: string }) => event.type)).toEqual(["CREATED"]);
 for (const [method, path] of [
  ["GET", monitor],
  ["GET", `${monitor}/events`],
  ["POST", `${monitor}/edit`],
  ["DELETE", `${monitor}/delete`],
 ]) {
  const missing = await call(method, path, method === "POST" ? { threshold: 99 } : undefined);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toMatchObject({ errorName: "MonitorService:MonitorNotFound", parameters: { enrollmentRid, monitorRid: first.id } });
 }
 expect(await kvGet("usage-monitors", enrollmentRid)).toEqual([second]);
});

test("concurrent monitor writes retain every edit and protect enrollment identity", async () => {
 const enrollmentRid = await register();
 const created = await Promise.all([10, 20].map((threshold) => call("POST", `/monitor/enrollment/${enrollmentRid}/create`, { threshold, scope: "storage" })));
 for (const response of created) expect(response.status).toBe(200);
 const monitors = await Promise.all(created.map((response) => response.json()));
 expect((await (await call("GET", `/monitor/enrollment/${enrollmentRid}`)).json()).monitors).toHaveLength(2);
 const id = monitors[0].id;
 const updates = await Promise.all([
  call("POST", `/monitor/enrollment/${enrollmentRid}/monitor/${id}/edit`, { name: "renamed", id: "forged", enrollmentRid: "other", events: [] }),
  call("POST", `/monitor/enrollment/${enrollmentRid}/monitor/${id}/edit`, { threshold: 30 }),
 ]);
 for (const response of updates) expect(response.status).toBe(200);
 const stored = await kvGet<Array<{ id: string; enrollmentRid: string; name?: string; threshold: number; events: Array<{ type: string }> }>>("usage-monitors", enrollmentRid);
 const edited = stored?.find((monitor) => monitor.id === id);
 expect(edited).toMatchObject({ id, enrollmentRid, name: "renamed", threshold: 30 });
 expect(edited?.events.map((event) => event.type)).toEqual(["CREATED", "EDITED", "EDITED"]);
 const events = await call("GET", `/monitor/enrollment/${enrollmentRid}/monitor/${id}/events`);
 expect(events.status).toBe(200);
 expect((await events.json()).events).toEqual(edited?.events);
 expect((await (await call("POST", `/monitor/enrollment/${enrollmentRid}`, { scope: "storage" })).json()).monitors).toHaveLength(2);
});
