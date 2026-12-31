import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { recordLlmUsage } from "../lib/llm-usage";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await migrate();

const suffix = crypto.randomUUID().slice(0, 8);
const stamp = new Date().toISOString();
const orgRid = `ri.multipass..organization.sec24u-${suffix}`;
const enrollment = "ri.control-panel.main.enrollment.fossantir";
const model = `ri.language-model-service..language-model.sec24-${suffix}`;
const projectRid = `ri.compass.main.project.sec24u-${suffix}`;
const resourceRid = `ri.foundry.main.dataset.sec24u-${suffix}`;
const request = { dateRange: { periodStart: "2020-01-01T00:00:00Z", periodEnd: "2090-01-01T00:00:00Z" } };
let outsider: CurrentUser;
let owner: CurrentUser;

const call = (user: CurrentUser, path: string) =>
 userContext.run(user, async () => {
  const url = new URL(`http://localhost/language-model-service/api/llm/usage/${enrollment}${path}`);
  const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request) }), url, url.pathname);
  return (await response?.json()) as { usage: { rid: string; timeseries: { data: { sum: { inputTokens: number } } }[] }[] };
 });

beforeAll(async () => {
 await loadServices();
 const [a, b] = await Promise.all([createUser({ username: `llm-out-${suffix}` }), createUser({ username: `llm-own-${suffix}` })]);
 const asCurrent = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });
 outsider = asCurrent(a);
 owner = asCurrent(b);
 createOrganization("sec24 llm org", orgRid);
 setOrganizationMembers(orgRid, [owner.id]);
 for (const [rid, type] of [[projectRid, "compass-project"], [resourceRid, "dataset"]] as const)
  resources.push({ rid, name: rid, type, parent: null, createdBy: owner.id, createdAt: stamp, updatedAt: stamp, organization: orgRid } as never);
 await recordLlmUsage({ enrollmentRid: enrollment, languageModelRid: model, projectRid, resourceRid, userId: owner.id, providerId: "echo", modelApiName: `sec24-${suffix}`, modelId: "echo", inputTokens: 100, outputTokens: 50, status: "ok" });
 await recordLlmUsage({ enrollmentRid: enrollment, languageModelRid: model, userId: outsider.id, providerId: "echo", modelApiName: `sec24-${suffix}`, modelId: "echo", inputTokens: 3, outputTokens: 1, status: "ok" });
});

test("a user cannot read another user's llm usage", async () => {
 const users = await call(outsider, `/${model}/users`);
 expect(users.usage.map((item) => item.rid)).toEqual([outsider.id]);
 const models = await call(outsider, "/language-models");
 const total = models.usage.find((item) => item.rid === model)?.timeseries.reduce((n, point) => n + point.data.sum.inputTokens, 0);
 expect(total).toBe(3);
});

test("the owner sees their usage by user, project and resource", async () => {
 expect((await call(owner, `/${model}/users`)).usage.map((item) => item.rid)).toEqual([owner.id]);
 expect((await call(owner, `/${model}/projects`)).usage.map((item) => item.rid)).toEqual([projectRid]);
 expect((await call(owner, `/${model}/resources`)).usage.map((item) => item.rid)).toEqual([resourceRid]);
});
