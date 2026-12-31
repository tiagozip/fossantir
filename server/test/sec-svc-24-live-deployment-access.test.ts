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
const orgRid = `ri.multipass..organization.sec24l-${suffix}`;
const modelRid = `ri.foundry-ml.main.model.sec24-${suffix}`;
const logicRid = `ri.eddie.main.logic.sec24l-${suffix}`;
const padding = Array.from({ length: 501 }, (_, i) => `ri.compass.main.folder.pad-${suffix}-${i}`);
let outsider: CurrentUser;
let owner: CurrentUser;

const call = (user: CurrentUser, method: string, path: string, input?: unknown) =>
 userContext.run(user, async () => {
  const url = new URL(`http://localhost${path}`);
  const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: input === undefined ? undefined : JSON.stringify(input) }), url, url.pathname);
  return { status: response?.status ?? 0, body: (await response?.json()) as any };
 });

beforeAll(async () => {
 await loadServices();
 const [a, b] = await Promise.all([createUser({ username: `live-out-${suffix}` }), createUser({ username: `live-own-${suffix}` })]);
 const asCurrent = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
 outsider = asCurrent(a);
 owner = asCurrent(b);
 createOrganization("sec24 pad org", orgRid);
 setOrganizationMembers(orgRid, [owner.id]);
 for (const [rid, type] of [[modelRid, "model"], [logicRid, "logic"]] as const)
  resources.push({ rid, name: rid, type, parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
});

test("live deployment config cannot be written for a model of another organization", async () => {
 const response = await call(outsider, "POST", "/foundry-ml-live/api/deployment/notify-model-version", { padding, modelRid, modelVersionRid: `ri.foundry-ml.main.model-version.v-${suffix}` });
 expect(response.status).toBe(404);
});

test("live deployment previews cannot be opened for a model of another organization", async () => {
 const response = await call(outsider, "POST", "/foundry-ml-live/api/deployment/preview", { padding, modelRid });
 expect(response.status).toBe(404);
});

test("the owner keeps access", async () => {
 const notified = await call(owner, "POST", "/foundry-ml-live/api/deployment/notify-model-version", { modelRid, modelVersionRid: `ri.foundry-ml.main.model-version.v-${suffix}` });
 expect(notified.status).toBe(200);
});
