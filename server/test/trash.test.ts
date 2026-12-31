import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { byRid, me, resources, scheduleFlush } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { trashedRids } from "../services/compass";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
 const url = new URL(`http://localhost/compass/api${path}`);
 const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
 const response = await dispatch(req, url, url.pathname);
 if (!response) throw new Error(`unhandled ${method} ${path}`);
 expect(response.status).toBeLessThan(300);
 return response;
};

const create = (type: "compass-project" | "compass-folder", parent: string) => {
 const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
 const time = new Date().toISOString();
 resources.push({ rid, type, parent, name: rid, createdBy: me.id, createdAt: time, updatedAt: time });
 scheduleFlush();
 return rid;
};

test("trash and restore both ordinary and service project resources", async () => {
 const rid = create("compass-folder", "ri.compass.main.folder.proj-demo");
 await call("POST", "/batch/trash/add", [rid]);
 expect(trashedRids.has(rid)).toBe(true);
 await call("POST", "/batch/trash/restore", [rid]);
 expect(trashedRids.has(rid)).toBe(false);
 await call("POST", "/batch/trash/service-projects/add", { resourceRids: [rid] });
 expect(trashedRids.has(rid)).toBe(true);
 await call("POST", "/batch/trash/service-projects/restore", { resourceRids: [rid] });
 expect(trashedRids.has(rid)).toBe(false);
 const child = create("compass-folder", rid);
 await call("POST", "/batch/trash/add", [rid]);
 expect(trashedRids.has(rid)).toBe(true);
 const unregistered = await call("POST", "/trash/unregister-from-compass", { resourceRids: [rid] });
 expect(await unregistered.json()).toEqual([{ type: "success", success: { rid } }]);
 expect(byRid(rid)).toBeUndefined();
 expect(byRid(child)).toBeUndefined();
 expect(trashedRids.has(rid)).toBe(false);
 expect(await (await call("POST", "/trash/unregister-from-compass", { resourceRids: [rid] })).json()).toEqual([{ type: "notFound", notFound: { rid } }]);
 const tracked = await call("PUT", "/trash/are-tracked-permanently-deleted-rids", [rid, child]);
 expect(await tracked.json()).toEqual({ [rid]: true, [child]: true });
});

test("register and unregister each deletion category persistently", async () => {
 const rid = `ri.test.${crypto.randomUUID()}`;
 for (const [kind, register, unregister, field] of [
  ["namespaces", "/trash/register-namespaces-for-deletion", "/trash/unregister-namespaces-for-deletion", "namespaceRids"],
  ["projects", "/trash/register-projects-for-deletion-v2", "/trash/unregister-projects-for-deletion", "projectRids"],
  ["resources", "/trash/register-resources-for-deletion", "/trash/unregister-resources-for-deletion", "resourceRids"],
 ]) {
  await call("POST", register, { [field]: [rid] });
  expect(await kvGet("compass-deletion-registration", `${kind}:${rid}`)).toEqual({ rid, kind });
  await call("POST", unregister, { [field]: [rid] });
  expect(await kvGet("compass-deletion-registration", `${kind}:${rid}`)).toBeUndefined();
 }
});

test("permanent deletion records project ownership and paginates", async () => {
 const namespace = "ri.compass.main.folder.home";
 const project = create("compass-project", namespace);
 const first = create("compass-folder", project);
 const second = create("compass-folder", project);
 await call("POST", "/batch/trash/add", [first, second]);
 await call("POST", "/trash/service-projects/delete", { rids: [first, second] });
 expect(byRid(first)).toBeUndefined();
 const tracked = await (await call("PUT", "/trash/are-tracked-permanently-deleted-rids", [first, "unknown"])).json();
 expect(tracked).toEqual({ [first]: true, unknown: false });
 const page = await (await call("GET", `/trash/${project}/permanently-deleted-rids?pageSize=1`)).json();
 expect(page.values).toHaveLength(1);
 expect(page.nextPageToken).toBe("1");
 const next = await (await call("GET", `/trash/${project}/permanently-deleted-rids?pageSize=1&pageToken=1`)).json();
 expect(new Set([...page.values, ...next.values])).toEqual(new Set([first, second]));
 await call("POST", "/trash/delete?deleteOptions=DO_NOT_REQUIRE_TRASHED", [project]);
 const projects = await (await call("GET", `/trash/${namespace}/permanently-deleted-projects`)).json();
 expect(projects.values).toContain(project);
});

test("permanent deletion keeps live resources unless the caller waives the trash requirement", async () => {
 const live = create("compass-folder", "ri.compass.main.folder.proj-demo");
 const child = create("compass-folder", live);
 expect(await (await call("POST", "/trash/delete", [live])).json()).toMatchObject([{ type: "failure" }]);
 expect(byRid(live)).toBeDefined();
 expect(byRid(child)).toBeDefined();
 expect(await (await call("PUT", "/trash/are-tracked-permanently-deleted-rids", [live])).json()).toEqual({ [live]: false });
 await call("POST", "/batch/trash/add", [live]);
 expect(await (await call("POST", "/trash/delete", [child])).json()).toEqual([{ type: "success", success: { rid: child } }]);
 await call("POST", "/batch/trash/restore", [live]);
 expect(await (await call("POST", "/trash/delete?deleteOptions=DO_NOT_REQUIRE_TRASHED", [live])).json()).toEqual([{ type: "success", success: { rid: live } }]);
 expect(byRid(live)).toBeUndefined();
});
