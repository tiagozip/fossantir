import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources, webhooks } from "../lib/store";
import { forgetWebhook, setWebhookSpec } from "../lib/webhook-runtime";
import { dispatch, loadServices } from "../router";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.whx-${suffix}`;
const rid = `ri.webhooks.main.webhook.${crypto.randomUUID()}`;
const loose = `ri.webhooks.main.webhook.${crypto.randomUUID()}`;
const executionId = crypto.randomUUID();
let owner: CurrentUser;
let attacker: CurrentUser;
let hits = 0;
const fixture = Bun.serve({ port: 0, fetch: () => { hits++; return Response.json({ ok: true }); } });

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/webhooks/api/executor${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = as(await createUser({ username: `whx-owner-${suffix}`, isAdmin: false }));
	attacker = as(await createUser({ username: `whx-attacker-${suffix}`, isAdmin: false }));
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `whx-${suffix}`, type: "compass-project" as Resource["type"], parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
	const url = `http://127.0.0.1:${fixture.port}/hook`;
	webhooks.push({ rid, url, name: "victim", parentFolderRid: project, createdBy: owner.id, createdAt: now, updatedAt: now });
	webhooks.push({ rid: loose, url, name: "loose", createdBy: owner.id, createdAt: now, updatedAt: now });
	setWebhookSpec(rid, { retries: 0 });
	setWebhookSpec(loose, { retries: 0 });
	await kvSet("webhook-executions", executionId, { id: executionId, webhookRid: rid, status: "succeeded", attempts: 1, latencyMs: 1, createdAt: now, outputs: { secretish: "victim-data" } });
	process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	fixture.stop(true);
	delete state.roleGrants[project];
	for (const id of [rid, loose]) {
		forgetWebhook(id);
		const index = webhooks.findIndex((w) => w.rid === id);
		if (index >= 0) webhooks.splice(index, 1);
	}
	const index = resources.findIndex((r) => r.rid === project);
	if (index >= 0) resources.splice(index, 1);
});

test("a user without access to a webhook's project cannot run it or read its executions", async () => {
	for (const path of ["/v1/synchronous", "/v0/asynchronous", "/v1/synchronous/unsaved"])
		expect((await call(attacker, "POST", path, { locator: { webhookRid: rid }, inputs: {} })).status).toBe(403);
	expect((await call(attacker, "POST", "/v1/synchronous", { locator: { webhookRid: loose }, inputs: {} })).status).toBe(403);
	expect(hits).toBe(0);
	expect((await call(attacker, "POST", `/v0/${rid}/executions`, {})).status).toBe(403);
	expect((await call(attacker, "GET", `/v0/status/${executionId}`)).status).toBe(403);
	const bulk = await call(attacker, "POST", "/v0/status/bulk", [executionId]);
	expect(JSON.stringify(await bulk.json())).not.toContain("victim-data");

	expect((await call(owner, "GET", `/v0/status/${executionId}`)).status).toBe(200);
	const run = await call(owner, "POST", "/v1/synchronous", { locator: { webhookRid: rid }, inputs: {} });
	expect(run.status).toBe(200);
	expect(hits).toBe(1);
});
