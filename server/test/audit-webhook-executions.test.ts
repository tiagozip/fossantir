import { afterAll, beforeAll, expect, test } from "bun:test";
import { kvSet } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources, webhooks } from "../lib/store";
import { forgetWebhook, setWebhookSpec } from "../lib/webhook-runtime";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.awe-${suffix}`;
const rid = `ri.webhooks.main.webhook.${crypto.randomUUID()}`;
const previous = { authz: process.env.FOSSANTIR_ENFORCE_AUTHZ, webhook: process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE };
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;
let failing = false;
const fixture = Bun.serve({
	port: 0,
	fetch: () => failing
		? new Response("broken", { status: 418 })
		: Response.json({ name: "Ada", age: 36, ratio: 0.5, ok: true, tags: ["a", 2], nested: { a: 1 }, gone: null }),
});

const person = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `awe-${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/webhooks/api/executor${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

const locator = { webhookRid: rid, version: 3 };
const inputs = [{ name: "who", value: "world" }];

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
	await loadServices();
	owner = await person("owner");
	viewer = await person("viewer");
	outsider = await person("outsider");
	const time = new Date().toISOString();
	resources.push({ rid: project, name: project, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: owner.id, createdAt: time, updatedAt: time });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
	webhooks.push({ rid, url: `http://127.0.0.1:${fixture.port}/hook`, name: "typed", parentFolderRid: project, createdBy: owner.id, createdAt: time, updatedAt: time });
	setWebhookSpec(rid, {
		retries: 0,
		inputs: ["who"],
		outputs: { name: "$.name", age: "$.age", ratio: "$.ratio", ok: "$.ok", tags: "$.tags", nested: "$.nested", gone: "$.gone" },
	});
});

afterAll(() => {
	for (const [key, value] of [["FOSSANTIR_ENFORCE_AUTHZ", previous.authz], ["FOSSANTIR_WEBHOOK_ALLOW_PRIVATE", previous.webhook]] as const) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	fixture.stop(true);
	forgetWebhook(rid);
	webhooks.splice(webhooks.findIndex((webhook) => webhook.rid === rid), 1);
	delete state.roleGrants[project];
	resources.splice(resources.findIndex((resource) => resource.rid === project), 1);
});

const parsed = [
	{ name: "name", value: { type: "string", string: "Ada" } },
	{ name: "age", value: { type: "integer", integer: 36 } },
	{ name: "ratio", value: { type: "double", double: 0.5 } },
	{ name: "ok", value: { type: "boolean", boolean: true } },
	{ name: "tags", value: { type: "list", list: { values: [{ type: "string", string: "a" }, { type: "integer", integer: 2 }] } } },
	{ name: "nested", value: { type: "record", record: { value: { a: 1 } } } },
	{ name: "gone", value: { type: "null", null: {} } },
];

test("a call answers with the success and failure unions the test panel reads", async () => {
	const success = await (await call(owner, "POST", "/v1/synchronous", { locator, inputs })).json();
	expect(success.result.type).toBe("success");
	expect(success.result.success.parsingResult).toEqual({ type: "success", success: { result: parsed } });
	expect(success.result.success.unparsed.result).toMatchObject({ name: "Ada", age: 36 });
	const draft = await (await call(owner, "POST", "/v1/synchronous/unsaved", {
		locator, inputs,
		config: { type: "magritteRestWebhook", magritteRestWebhook: { calls: [{ callId: "call-1" }] } },
	})).json();
	expect(draft.result.success.unparsed.result).toMatchObject({ "call-1": { name: "Ada" } });
	failing = true;
	try {
		const failure = await (await call(owner, "POST", "/v1/synchronous", { locator, inputs })).json();
		expect(failure.result).toMatchObject({ type: "failure", failure: { type: "error", error: { safeErrorMessage: "endpoint responded with HTTP 418" } } });
	} finally {
		failing = false;
	}
});

test("history rows carry the locator, trigger, state and inputs the history page reads", async () => {
	const { instanceId } = await (await call(owner, "POST", "/v1/synchronous", { locator, inputs })).json();
	const history = async (user: CurrentUser) => {
		const response = await call(user, "POST", `/v0/${rid}/executions`);
		expect(response.status).toBe(200);
		return (await response.json()).executions.find((entry: { webhookInstanceId: string }) => entry.webhookInstanceId === instanceId);
	};
	const mine = await history(owner);
	expect(mine).toMatchObject({
		locator,
		webhookExecutionArgs: { userId: owner.id },
		inputs,
		state: { type: "finishedWithSuccess", finishedWithSuccess: { result: { type: "parsed" } } },
	});
	const shown = mine.state.finishedWithSuccess.result.parsed.result;
	expect(shown).toHaveLength(parsed.length);
	for (const output of parsed) expect(shown).toContainEqual(output);
	expect(Number.isNaN(Date.parse(mine.triggeredOn))).toBe(false);
	const theirs = await history(viewer);
	expect(theirs.state).toEqual({ type: "finishedWithSuccess", finishedWithSuccess: {} });
	expect(theirs.outputs).toBeUndefined();
	expect(await (await call(viewer, "GET", `/v0/status/${instanceId}`)).text()).not.toContain("Ada");
	expect(await (await call(viewer, "POST", "/v0/status/bulk", [instanceId])).text()).not.toContain("Ada");
	expect((await call(outsider, "POST", `/v0/${rid}/executions`)).status).toBe(403);
});

test("executions stored before attribution still render", async () => {
	const id = crypto.randomUUID();
	await kvSet("webhook-executions", id, { id, webhookRid: rid, status: "failed", attempts: 1, latencyMs: 1, error: "boom", createdAt: new Date().toISOString() });
	const status = await (await call(owner, "GET", `/v0/status/${id}`)).json();
	expect(status).toMatchObject({
		webhookInstanceId: id,
		locator: { webhookRid: rid, version: 1 },
		inputs: [],
		state: { type: "finishedWithFailure", finishedWithFailure: { error: { safeErrorMessage: "boom" } } },
	});
});
