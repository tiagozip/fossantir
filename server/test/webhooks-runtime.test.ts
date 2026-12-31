import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { migrate, pg } from "../db";
import { putCredential } from "../lib/credentials";
import { webhooks } from "../lib/store";
import {
	invokeWebhook,
	listWebhookExecutions,
	WebhookRuntimeError,
} from "../lib/webhook-runtime";
import type { Ctx } from "../router";
import webhooksService from "../services/webhooks";

type Received = { method: string; path: string; headers: Headers; body: string };

const received: Received[] = [];
let flakyCalls = 0;
let slowDelayMs = 0;

const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	async fetch(req) {
		const url = new URL(req.url);
		const body = await req.text();
		received.push({ method: req.method, path: url.pathname, headers: req.headers, body });
		if (url.pathname.startsWith("/orders/")) {
			return Response.json({ order: { status: "shipped" }, items: [{ sku: "abc" }] });
		}
		if (url.pathname === "/flaky") {
			flakyCalls += 1;
			if (flakyCalls === 1) return new Response("busy", { status: 503 });
			return Response.json({ ok: true });
		}
		if (url.pathname === "/always-down") return new Response("down", { status: 503 });
		if (url.pathname === "/slow") {
			await Bun.sleep(slowDelayMs);
			return Response.json({ ok: true });
		}
		if (url.pathname === "/text") return new Response("plain words");
		return Response.json({ ok: true });
	},
});

const base = `http://127.0.0.1:${server.port}`;

const request = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		...(body
			? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }
			: {}),
	});
	const ctx: Ctx = { req, url, path, method, body: async () => body ?? {} };
	const response = await webhooksService.handle(ctx);
	if (!response) return undefined;
	if (response.status === 204) return { status: 204, body: null };
	return { status: response.status, body: await response.json() };
};

const createWebhook = async (name: string, url: string, execution?: unknown) => {
	const response = await request("POST", "/webhooks/api/webhooks", { name, url, execution });
	return response?.body.rid as string;
};

beforeAll(async () => {
	process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
	await migrate();
	await pg`delete from webhooks`;
	webhooks.length = 0;
	await putCredential("webhook-secrets", "apiToken", "tok-123");
	await putCredential("webhook-secrets", "signingKey", "sign-456");
});

afterAll(() => {
	delete process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
	server.stop(true);
});

describe("webhook runtime", () => {
	test("renders the request, maps outputs and redacts secrets in history", async () => {
		const rid = await createWebhook("orders", `${base}/orders/placeholder`, {
			url: `${base}/orders/{{input.orderId}}`,
			method: "POST",
			headers: { authorization: "Bearer {{secret.apiToken}}", "x-tenant": "{{input.tenant}}" },
			body: { order: { id: "{{input.orderId}}", quantity: "{{input.quantity}}" } },
			inputs: ["orderId", "tenant", "quantity"],
			outputs: { status: "$.order.status", firstItem: "$.items[0].sku" },
		});
		received.length = 0;
		const execution = await invokeWebhook(rid, { orderId: "42", tenant: "acme", quantity: 3 });

		expect(execution.status).toBe("succeeded");
		expect(execution.httpStatus).toBe(200);
		expect(execution.outputs).toEqual({ status: "shipped", firstItem: "abc" });
		expect(received).toHaveLength(1);
		expect(received[0].method).toBe("POST");
		expect(received[0].path).toBe("/orders/42");
		expect(received[0].headers.get("authorization")).toBe("Bearer tok-123");
		expect(received[0].headers.get("x-tenant")).toBe("acme");
		expect(JSON.parse(received[0].body)).toEqual({ order: { id: "42", quantity: 3 } });
		expect(execution.request?.headers.authorization).toBe("Bearer [redacted]");
		expect(execution.request?.body ?? "").not.toContain("tok-123");
	});

	test("retries after a 503 and succeeds on the next attempt", async () => {
		flakyCalls = 0;
		const rid = await createWebhook("flaky", `${base}/flaky`, { retries: 2, backoffMs: 1 });
		const execution = await invokeWebhook(rid, {});
		expect(execution.status).toBe("succeeded");
		expect(execution.attempts).toBe(2);
		expect(execution.httpStatus).toBe(200);
	});

	test("fails after exhausting retries on persistent 5xx", async () => {
		const rid = await createWebhook("down", `${base}/always-down`, { retries: 2, backoffMs: 1 });
		const execution = await invokeWebhook(rid, {});
		expect(execution.status).toBe("failed");
		expect(execution.attempts).toBe(3);
		expect(execution.httpStatus).toBe(503);
		expect(execution.error).toContain("HTTP 503");
	});

	test("times out slow endpoints", async () => {
		slowDelayMs = 300;
		const rid = await createWebhook("slow", `${base}/slow`, { timeoutMs: 50, retries: 0 });
		const execution = await invokeWebhook(rid, {});
		slowDelayMs = 0;
		expect(execution.status).toBe("failed");
		expect(execution.error).toContain("timed out");
	});

	test("signs the body with an HMAC over the secret", async () => {
		received.length = 0;
		const rid = await createWebhook("signed", `${base}/hook`, {
			body: { event: "ping" },
			signing: { secret: "signingKey" },
		});
		const execution = await invokeWebhook(rid, {});
		expect(execution.status).toBe("succeeded");
		const expected = `sha256=${createHmac("sha256", "sign-456").update(received[0].body).digest("hex")}`;
		expect(received[0].headers.get("x-fossantir-signature")).toBe(expected);
	});

	test("blocks private network destinations unless allowed", async () => {
		const rid = await createWebhook("ssrf", `${base}/hook`, {});
		delete process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
		received.length = 0;
		try {
			const execution = await invokeWebhook(rid, {});
			expect(execution.status).toBe("failed");
			expect(execution.error).toContain("private network address");
			expect(received).toHaveLength(0);
		} finally {
			process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
		}
	});

	test("fails a non json response when outputs are declared", async () => {
		const rid = await createWebhook("text", `${base}/text`, { outputs: { value: "$.a" } });
		const execution = await invokeWebhook(rid, {});
		expect(execution.status).toBe("failed");
		expect(execution.error).toContain("not JSON");
	});

	test("rejects undeclared and missing inputs", async () => {
		const rid = await createWebhook("typed", `${base}/hook`, {
			inputs: ["id"],
			body: { id: "{{input.id}}" },
		});
		const missing = await invokeWebhook(rid, {}).catch((error: unknown) => error);
		expect(missing).toBeInstanceOf(WebhookRuntimeError);
		expect((missing as WebhookRuntimeError).status).toBe(400);
		const undeclared = await invokeWebhook(rid, { id: "1", extra: true }).catch(
			(error: unknown) => error,
		);
		expect(undeclared).toBeInstanceOf(WebhookRuntimeError);
		expect((undeclared as WebhookRuntimeError).message).toContain("extra");
	});

	test("reports a missing secret as a failed execution", async () => {
		const rid = await createWebhook("nosecret", `${base}/hook`, {
			headers: { authorization: "{{secret.doesNotExist}}" },
		});
		const execution = await invokeWebhook(rid, {});
		expect(execution.status).toBe("failed");
		expect(execution.error).toContain("doesNotExist");
	});

	test("records history newest first through the routes", async () => {
		const rid = await createWebhook("history", `${base}/hook`, {});
		await invokeWebhook(rid, {});
		await invokeWebhook(rid, {});
		const executeRoute = await request("POST", `/webhooks/api/webhooks/${rid}/execute`, {
			inputs: {},
		});
		expect(executeRoute?.status).toBe(200);
		expect(executeRoute?.body.status).toBe("succeeded");
		const history = await request("GET", `/webhooks/api/webhooks/${rid}/executions`);
		expect(history?.status).toBe(200);
		expect(history?.body.values).toHaveLength(3);
		expect(history?.body.values[0].id).toBe(executeRoute?.body.id);
		expect(listWebhookExecutions(rid)).toHaveLength(3);
		expect(typeof history?.body.values[0].latencyMs).toBe("number");
	});

	test("returns 404 for unknown webhooks on execute and history", async () => {
		const missingRid = "ri.webhooks.main.webhook.nope";
		const execute = await request("POST", `/webhooks/api/webhooks/${missingRid}/execute`, {});
		expect(execute?.status).toBe(404);
		const history = await request("GET", `/webhooks/api/webhooks/${missingRid}/executions`);
		expect(history?.status).toBe(404);
	});

	test("rejects invalid execution specs on create", async () => {
		const response = await request("POST", "/webhooks/api/webhooks", {
			name: "bad",
			url: `${base}/hook`,
			execution: { method: "TRACE" },
		});
		expect(response?.status).toBe(400);
		expect(webhooks.some((webhook) => webhook.name === "bad")).toBe(false);
	});

	test("deleting a webhook drops its history", async () => {
		const rid = await createWebhook("gone", `${base}/hook`, {});
		await invokeWebhook(rid, {});
		const del = await request("DELETE", `/webhooks/api/webhooks/${rid}`);
		expect(del?.status).toBe(204);
		expect(listWebhookExecutions(rid)).toHaveLength(0);
	});
});
