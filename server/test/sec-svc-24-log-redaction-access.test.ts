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
const orgRid = `ri.multipass..organization.sec24r-${suffix}`;
const modelRid = `ri.foundry-ml.main.model.sec24-${suffix}`;
const logicRid = `ri.eddie.main.logic.sec24r-${suffix}`;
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
 const [a, b] = await Promise.all([createUser({ username: `red-out-${suffix}` }), createUser({ username: `red-own-${suffix}` })]);
 const asCurrent = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
 outsider = asCurrent(a);
 owner = asCurrent(b);
 createOrganization("sec24 pad org", orgRid);
 setOrganizationMembers(orgRid, [owner.id]);
 for (const [rid, type] of [[modelRid, "model"], [logicRid, "logic"]] as const)
  resources.push({ rid, name: rid, type, parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
});

const redaction = "/foundry-telemetry-service/api/redaction/enablement";

test("log redaction overrides cannot be written on resources of another organization", async () => {
 const batch = { resources: [...padding.map((rid) => ({ owningRid: rid, override: { type: "clear", clear: {} } })), { owningRid: logicRid, override: { type: "enable", enable: {} } }] };
 await call(outsider, "POST", `${redaction}/batch/resources`, batch);
 const seen = await call(owner, "PUT", `${redaction}/resources`, { owningRids: [logicRid] });
 expect(seen.body.resources[logicRid].override.type).toBe("clear");
 const direct = await call(outsider, "POST", `${redaction}/resource/${logicRid}`, { type: "enable", enable: {} });
 expect(direct.status).toBe(404);
});

test("log redaction lookups hide resources of another organization", async () => {
 const read = await call(outsider, "PUT", `${redaction}/resources`, { owningRids: [...padding, logicRid] });
 expect(read.body.resources?.[logicRid]).toBeUndefined();
});

test("log redaction attribution cannot be rewritten on resources of another organization", async () => {
 const response = await call(outsider, "POST", `${redaction}/batch/resources/update-project-attribution`, { resources: [...padding, logicRid] });
 expect(response.status).toBe(404);
});

test("the owner keeps access", async () => {
 const response = await call(owner, "POST", `${redaction}/batch/resources`, { resources: [{ owningRid: logicRid, override: { type: "disable", disable: {} } }] });
 expect(response.status).toBe(200);
});
