import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { webhooks } from "../lib/store";
import { forgetWebhook, setWebhookSpec } from "../lib/webhook-runtime";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const raw = async (path: string, method = "POST", input: unknown = {}) => {
	const url = new URL(`http://localhost/webhooks/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(input) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const call = async (path: string, method = "POST", input: unknown = {}) => {
	const response = await raw(path, method, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("executor returns mapped results and tracks only saved runs", async () => {
	const rid = `ri.webhooks.main.webhook.${crypto.randomUUID()}`;
	const url = "http://127.0.0.1:7579/fixture";
	const timestamp = new Date().toISOString();
	webhooks.push({ rid, url, name: "Fixture", createdBy: "tester", createdAt: timestamp, updatedAt: timestamp });
	const spec = { outputs: { doubled: "$.doubled" }, retries: 0 };
	const saved = { ...spec, inputs: ["value"] };
	setWebhookSpec(rid, saved);
	const allowPrivate = process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
	process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
	const fixture = Bun.serve({ port: 7579, async fetch(request) {
		const { value } = await request.json();
		return Response.json({ doubled: 2 * value });
	} });
	try {
		const locator = { webhookRid: rid };
		const sync = await call("/executor/v1/synchronous", "POST", { locator, inputs: [{ name: "value", value: 4 }] });
		expect(sync.outputs).toEqual({ doubled: 8 });
		const draft = await call("/executor/v1/synchronous/unsaved", "POST", { locator, config: { ...spec, body: { value: 7 } } });
		expect(draft.outputs).toEqual({ doubled: 14 });
		expect(await kvGet("webhook-executions", sync.instanceId)).toMatchObject({ webhookRid: rid, status: "succeeded", outputs: { doubled: 8 } });
		expect(await kvGet("webhook-executions", draft.instanceId)).toBeUndefined();
		const { instanceId } = await call("/executor/v0/asynchronous", "POST", { locator, inputs: { value: 5 } });
		const statusPath = `/executor/v0/status/${instanceId}`;
		const deadline = Date.now() + 5_000;
		let asynchronous = await call(statusPath, "GET");
		while (asynchronous.status === "running" && Date.now() < deadline) {
			await Bun.sleep(20);
			asynchronous = await call(statusPath, "GET");
		}
		expect(asynchronous).toMatchObject({ status: "succeeded", outputs: { doubled: 10 } });
		const bulk = await call("/executor/v0/status/bulk", "POST", [instanceId, sync.instanceId, draft.instanceId]);
		expect(Object.keys(bulk)).toEqual([instanceId, sync.instanceId]);
		const history = await call(`/executor/v0/${rid}/executions`);
		expect(history.executions.map((entry: { instanceId: string }) => entry.instanceId)).toEqual([instanceId, sync.instanceId]);
		expect(history.nextPageToken).toBeNull();
		expect(history.executions[1].outputs).toEqual({ doubled: 8 });
		expect(sync.status).toBe("succeeded");
		for (let n = 0; n < 26; n++) await call("/executor/v1/synchronous", "POST", { locator, inputs: [{ name: "value", value: n }] });
		const first = await call(`/executor/v0/${rid}/executions`);
		expect(first.executions).toHaveLength(25);
		expect(first.nextPageToken).toBe("25");
		const second = await call(`/executor/v0/${rid}/executions?pageToken=25`);
		expect(second.executions).toHaveLength(3);
		expect(second.nextPageToken).toBeNull();
		expect(second.executions.map((entry: { instanceId: string }) => entry.instanceId)).toContain(instanceId);
		expect((await raw("/executor/v0/status/nope", "GET")).status).toBe(404);
		expect((await raw("/executor/v0/ri.webhooks.main.webhook.nope/executions")).status).toBe(404);
		expect((await raw("/executor/v1/synchronous", "POST", { locator: { webhookRid: "ri.webhooks.main.webhook.nope" } })).status).toBe(404);
		const bad = await raw("/executor/v1/synchronous", "POST", { locator, inputs: [{ name: "value", value: 1 }, { name: "extra", value: 1 }] });
		expect(bad.status).toBe(400);
		expect((await bad.json()).errorName).toBe("WebhooksService:InvalidExecutionInputs");
		const escapeUrl = await raw("/executor/v1/synchronous/unsaved", "POST", { locator, config: { ...spec, url: "http://127.0.0.1:7579/other" } });
		expect(escapeUrl.status).toBe(400);
		const secretAttempt = await raw("/executor/v1/synchronous/unsaved", "POST", { locator, config: { ...spec, body: { token: "{{ secret.api_key }}" } } });
		expect(secretAttempt.status).toBe(400);
		forgetWebhook(rid);
		expect(await call(`/executor/v0/status/${sync.instanceId}`, "GET")).toMatchObject({ status: "succeeded", outputs: { doubled: 8 } });
		expect(await call("/executor/v0/status/bulk", "POST", [instanceId, draft.instanceId])).toEqual({ [instanceId]: asynchronous });
		const persisted = await call(`/executor/v0/${rid}/executions?pageToken=25`);
		expect(persisted.executions.map((entry: { instanceId: string }) => entry.instanceId)).toContain(sync.instanceId);
	} finally {
		fixture.stop(true);
		if (allowPrivate === undefined) delete process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
		else process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = allowPrivate;
		webhooks.splice(webhooks.findIndex((entry) => entry.rid === rid), 1);
		forgetWebhook(rid);
	}
});
