import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await migrate();

const stamp = new Date().toISOString();
const suffix = crypto.randomUUID().slice(0, 8);
const orgRid = `ri.multipass..organization.sec24j-${suffix}`;
const importRid = `ri.foundry.main.dataset.sec24j-${suffix}`;
let outsider: CurrentUser;
let owner: CurrentUser;
let jobId = "";

const call = (user: CurrentUser, method: string, path: string, input?: unknown) =>
 userContext.run(user, async () => {
  const url = new URL(`http://localhost/ai-fde/api/ontologize/links${path}`);
  const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
  return { status: response?.status ?? 0, body: (await response?.json()) as any };
 });

beforeAll(async () => {
 await loadServices();
 const [a, b] = await Promise.all([createUser({ username: `job-out-${suffix}` }), createUser({ username: `job-own-${suffix}` })]);
 const asCurrent = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
 outsider = asCurrent(a);
 owner = asCurrent(b);
 createOrganization("sec24 job org", orgRid);
 setOrganizationMembers(orgRid, [owner.id]);
 resources.push({ rid: importRid, name: "import", type: "dataset", parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
 const created = await call(owner, "POST", "", { importRid, linkTypeUri: "secret-link" });
 expect(created.status).toBe(200);
 jobId = created.body.id;
});

test("another organization cannot read, change or delete a links job", async () => {
 expect((await call(outsider, "GET", `/${jobId}`)).status).toBe(404);
 expect((await call(outsider, "GET", `/v2/${jobId}`)).status).toBe(404);
 expect((await call(outsider, "PUT", `/${jobId}/update-links-job`, { sparkProfiles: ["huge"] })).status).toBe(404);
 expect((await call(outsider, "DELETE", `/${jobId}`)).status).toBe(404);
 const kept = await call(owner, "GET", `/${jobId}`);
 expect(kept.status).toBe(200);
 expect(kept.body.sparkProfiles).toBeUndefined();
});

test("another organization cannot create a links job on a foreign import", async () => {
 const padding = Array.from({ length: 501 }, (_, i) => `ri.compass.main.folder.jpad-${suffix}-${i}`);
 expect((await call(outsider, "POST", "", { padding, importRid })).status).toBe(404);
});

test("the owner keeps full access", async () => {
 const listed = await call(owner, "GET", `/${importRid}/all`);
 expect(listed.body.jobs.map((job: { id: string }) => job.id)).toEqual([jobId]);
 expect((await call(owner, "PUT", `/${jobId}/update-links-job`, { sparkProfiles: ["small"] })).body.sparkProfiles).toEqual(["small"]);
 expect((await call(owner, "DELETE", `/${jobId}`)).status).toBe(200);
});
