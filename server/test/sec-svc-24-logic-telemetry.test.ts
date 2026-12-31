import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { addExecution } from "../services/_logic-execution-store";

await migrate();

const stamp = new Date().toISOString();
const suffix = crypto.randomUUID().slice(0, 8);
const logicRid = `ri.eddie.main.logic.sec24-${suffix}`;
const openRid = `ri.eddie.main.logic.sec24-open-${suffix}`;
const functionId = "fn";
const secretId = crypto.randomUUID();
const ownId = crypto.randomUUID();
const openId = crypto.randomUUID();
const orgRid = `ri.multipass..organization.sec24-${suffix}`;
let outsider: CurrentUser;
let victim: CurrentUser;

const call = (user: CurrentUser, path: string, input: unknown) =>
 userContext.run(user, async () => {
  const url = new URL(`http://localhost/eddie-logic-executor/api${path}`);
  const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }), url, url.pathname);
  return { status: response?.status ?? 0, body: (await response?.json()) as any };
 });

beforeAll(async () => {
 await loadServices();
 const [a, b] = await Promise.all([createUser({ username: `outsider-${suffix}` }), createUser({ username: `victim-${suffix}` })]);
 const asCurrent = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
 outsider = asCurrent(a);
 victim = asCurrent(b);
 createOrganization("sec24 org", orgRid);
 setOrganizationMembers(orgRid, [victim.id]);
 resources.push({ rid: logicRid, name: "private", type: "logic", parent: null, createdBy: victim.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
 resources.push({ rid: openRid, name: "open", type: "logic", parent: null, createdBy: `shared-${suffix}`, createdAt: stamp, updatedAt: stamp } as never);
 const base = { logicRid, functionId, versionId: "v1", userId: victim.id, executionStartTimestamp: stamp, arguments: { secret: "hunter2" }, debugMessages: [{ content: "private debug" }] };
 addExecution({ ...base, executionId: secretId });
 addExecution({ ...base, executionId: ownId, userId: outsider.id });
 addExecution({ ...base, executionId: openId, logicRid: openRid });
});

test("telemetry hides executions of logic the caller cannot read", async () => {
 const details = await call(outsider, "/telemetry/get-execution-details-batch", { executionIds: [secretId, ownId] });
 expect(Object.keys(details.body.executionDetails)).toEqual([ownId]);
 const metadata = await call(outsider, "/telemetry/get-execution-metadata-batch", { executionIds: [secretId, ownId] });
 expect(Object.keys(metadata.body.executionMetadata)).toEqual([ownId]);
 const messages = await call(outsider, `/telemetry/get-debug-messages-page/${secretId}`, { pageSize: 10 });
 expect(messages.body.messages).toEqual([]);
});

test("telemetry still shows executions of readable logic and the owner's own runs", async () => {
 const shared = await call(outsider, "/telemetry/get-execution-details-batch", { executionIds: [openId] });
 expect(shared.body.executionDetails[openId].arguments.secret).toBe("hunter2");
 const owner = await call(victim, "/telemetry/get-execution-details-batch", { executionIds: [secretId] });
 expect(Object.keys(owner.body.executionDetails)).toEqual([secretId]);
 const page = await call(victim, `/telemetry/get-executions-page-for-function/${logicRid}/${functionId}`, { pageSize: 10 });
 expect(page.body.executions.map((e: { executionId: string }) => e.executionId)).toContain(secretId);
});
