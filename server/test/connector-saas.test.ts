import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { getKind } from "../lib/connectors";
import { previewRows } from "../lib/dataset-rows";
import { forgetTokens } from "../lib/saas-oauth";
import { describeDelivery, verifySignature } from "../lib/saas-webhooks";
import { schemaOf } from "../lib/store";
import { connectorSaas, saasHooks } from "../services/connector-saas";
import connectors from "../services/connectors";
import magritteCoordinator from "../services/magritte-coordinator";
import type { Ctx } from "../router";

type Svc = { handle: (ctx: Ctx) => unknown };

const call = (
	svc: Svc,
	path: string,
	method: string,
	body?: unknown,
	headers: Record<string, string> = {},
	raw?: string,
) => {
	const url = new URL(`http://localhost${path}`);
	const init: RequestInit = { method, headers };
	if (raw !== undefined) init.body = raw;
	return svc.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, init),
		body: async () => body ?? {},
	}) as Promise<Response>;
};

const hmacHex = (secret: string, data: string) =>
	createHmac("sha256", secret).update(data).digest("hex");

let server: ReturnType<typeof Bun.serve>;
let base = "";
let received: Array<{
	path: string;
	headers: Record<string, string>;
	body: string;
}> = [];
let failExport = 0;

beforeAll(() => {
	process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";
	process.env.SAAS_TEST_SECRET = "whsec_test";
	process.env.SAAS_TEST_TOKEN = "tok";
	process.env.SAAS_CLIENT_SECRET = "csec";
	server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: async (req) => {
			const url = new URL(req.url);
			const text = await req.text();
			if (url.pathname === "/sink") {
				if (failExport > 0) {
					failExport--;
					return new Response("no", { status: 400 });
				}
				received.push({
					path: url.pathname,
					headers: Object.fromEntries(req.headers),
					body: text,
				});
				return Response.json({ ok: true });
			}
			if (url.pathname === "/token") {
				const form = Object.fromEntries(new URLSearchParams(text));
				if (form.grant_type === "authorization_code") {
					if (form.code !== "abc" || !form.code_verifier)
						return Response.json({ error: "invalid_grant" }, { status: 400 });
					return Response.json({
						access_token: "acc",
						refresh_token: "ref-1",
						expires_in: 100,
					});
				}
				return Response.json({ error: "bad" }, { status: 400 });
			}
			if (url.pathname === "/v1/customers") {
				if (req.headers.get("authorization") !== "Bearer tok")
					return new Response("no", { status: 401 });
				return Response.json({
					data: [
						{ id: "cus_1", name: "A", created: 1700000000 },
						{ id: "cus_2", name: "B", created: 1700000100 },
					],
					has_more: false,
				});
			}
			return new Response("missing", { status: 404 });
		},
	});
	base = `http://127.0.0.1:${server.port}`;
});

afterAll(() => {
	server.stop(true);
	forgetTokens();
	delete process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE;
});

test("registers every saas source as a connector kind and lists them", async () => {
	const res = await call(connectors, "/fossantir/api/connectors/kinds", "GET");
	const ids = ((await res.json()) as Array<{ id: string }>).map((k) => k.id);
	for (const id of [
		"salesforce",
		"hubspot",
		"zendesk",
		"jira",
		"github",
		"gitlab",
		"slack",
		"google-sheets",
		"airtable",
		"notion",
		"stripe",
		"shopify",
		"servicenow",
		"odata",
		"sap-odata",
		"graphql",
		"sharepoint",
		"onedrive",
		"rest-template",
		"webhook-events",
	])
		expect(ids).toContain(id);
	expect(getKind("stripe")?.configFields.find((f) => f.key === "token")?.secret).toBe(true);
	const catalog = await (
		await call(connectorSaas, "/fossantir/api/connectors/saas/sources", "GET")
	).json();
	expect(catalog.length).toBeGreaterThanOrEqual(61);
	expect(catalog.find((s: { id: string }) => s.id === "stripe").webhook).toBe("stripe");
});

test("syncs a saas source into a dataset through the connector routes", async () => {
	const created = await call(connectors, "/fossantir/api/connectors", "POST", {
		name: "stripe customers",
		kind: "stripe",
		config: {
			baseUrl: base,
			stream: "customers",
			authType: "bearer",
			token: "env:SAAS_TEST_TOKEN",
		},
	});
	expect(created.status).toBe(201);
	const { id } = await created.json();
	const synced = await call(connectors, `/fossantir/api/connectors/${id}/sync`, "POST");
	expect(synced.status).toBe(200);
	const body = await synced.json();
	expect(body.result.rowCount).toBe(2);
	expect(schemaOf(body.result.datasetRid)?.fields.map((f) => f.name)).toEqual([
		"id",
		"name",
		"created",
	]);
	expect((await previewRows(body.result.datasetRid, 5)).rows[1]).toEqual(["cus_2", "B", "1700000100"]);
});

test("rejects a literal token and a bad stream", async () => {
	const literal = await call(connectors, "/fossantir/api/connectors", "POST", {
		name: "x",
		kind: "stripe",
		config: { token: "sk_live_literal" },
	});
	expect(literal.status).toBe(400);
	const created = await call(connectors, "/fossantir/api/connectors", "POST", {
		name: "bad stream",
		kind: "stripe",
		config: { baseUrl: base, stream: "nope", token: "env:SAAS_TEST_TOKEN" },
	});
	const { id } = await created.json();
	const synced = await call(connectors, `/fossantir/api/connectors/${id}/sync`, "POST");
	expect(synced.status).toBe(502);
	expect((await synced.json()).error).toContain("unknown stream nope");
});

test("source test and preview routes resolve secrets and report", async () => {
	const ok = await call(connectorSaas, "/fossantir/api/connectors/saas/sources/stripe/test", "POST", {
		config: { baseUrl: base, stream: "customers", authType: "bearer", token: "env:SAAS_TEST_TOKEN" },
	});
	expect((await ok.json()).ok).toBe(true);
	const preview = await call(connectorSaas, "/fossantir/api/connectors/saas/sources/stripe/preview", "POST", {
		config: { baseUrl: base, stream: "customers", authType: "bearer", token: "env:SAAS_TEST_TOKEN" },
	});
	const shape = await preview.json();
	expect(shape.columns).toEqual([
		{ name: "id", type: "STRING" },
		{ name: "name", type: "STRING" },
		{ name: "created", type: "INTEGER" },
	]);
	const literal = await call(connectorSaas, "/fossantir/api/connectors/saas/sources/stripe/test", "POST", {
		config: { baseUrl: base, token: "literal" },
	});
	expect(literal.status).toBe(400);
	const unknown = await call(connectorSaas, "/fossantir/api/connectors/saas/sources/nope/test", "POST", { config: {} });
	expect(unknown.status).toBe(404);
});

test("verifies github, gitlab, stripe, shopify, slack, zendesk, hubspot and generic signatures", () => {
	const raw = '{"a":1}';
	const secret = "s";
	const h = (map: Record<string, string>) => ({ get: (k: string) => map[k.toLowerCase()] ?? null });
	const now = Date.now();
	const ts = Math.floor(now / 1000);
	expect(verifySignature("github", { headers: h({ "x-hub-signature-256": `sha256=${hmacHex(secret, raw)}` }), raw, secret }).ok).toBe(true);
	expect(verifySignature("github", { headers: h({ "x-hub-signature-256": "sha256=00" }), raw, secret }).ok).toBe(false);
	expect(verifySignature("jira", { headers: h({ "x-hub-signature": `sha256=${hmacHex(secret, raw)}` }), raw, secret }).ok).toBe(true);
	expect(verifySignature("gitlab", { headers: h({ "x-gitlab-token": secret }), raw, secret }).ok).toBe(true);
	expect(verifySignature("gitlab", { headers: h({ "x-gitlab-token": "x" }), raw, secret }).ok).toBe(false);
	const stripe = `t=${ts},v1=${hmacHex(secret, `${ts}.${raw}`)}`;
	expect(verifySignature("stripe", { headers: h({ "stripe-signature": stripe }), raw, secret, now }).ok).toBe(true);
	expect(verifySignature("stripe", { headers: h({ "stripe-signature": stripe }), raw, secret, now: now + 3_600_000 }).reason).toBe("timestamp outside tolerance");
	const shop = createHmac("sha256", secret).update(raw).digest("base64");
	expect(verifySignature("shopify", { headers: h({ "x-shopify-hmac-sha256": shop }), raw, secret }).ok).toBe(true);
	const slack = `v0=${hmacHex(secret, `v0:${ts}:${raw}`)}`;
	expect(verifySignature("slack", { headers: h({ "x-slack-signature": slack, "x-slack-request-timestamp": String(ts) }), raw, secret, now }).ok).toBe(true);
	expect(verifySignature("slack", { headers: h({ "x-slack-signature": slack, "x-slack-request-timestamp": String(ts - 4000) }), raw, secret, now }).ok).toBe(false);
	const zd = createHmac("sha256", secret).update(`123${raw}`).digest("base64");
	expect(verifySignature("zendesk", { headers: h({ "x-zendesk-webhook-signature": zd, "x-zendesk-webhook-signature-timestamp": "123" }), raw, secret }).ok).toBe(true);
	const hub1 = createHash("sha256").update(`${secret}${raw}`).digest("hex");
	expect(verifySignature("hubspot", { headers: h({ "x-hubspot-signature": hub1 }), raw, secret }).ok).toBe(true);
	const stamp = String(now);
	const hub3 = createHmac("sha256", secret).update(`POSThttps://x/hook${raw}${stamp}`).digest("base64");
	expect(verifySignature("hubspot", { headers: h({ "x-hubspot-signature-v3": hub3, "x-hubspot-request-timestamp": stamp }), raw, secret, method: "POST", uri: "https://x/hook", now }).ok).toBe(true);
	expect(verifySignature("hmac-sha256", { headers: h({ "x-sig": hmacHex(secret, raw) }), raw, secret, signatureHeader: "x-sig" }).ok).toBe(true);
	expect(verifySignature("token", { headers: h({ "x-webhook-token": secret }), raw, secret }).ok).toBe(true);
	expect(verifySignature("github", { headers: h({}), raw, secret: "" }).reason).toBe("no secret configured");
	expect(describeDelivery("github", h({ "x-github-event": "push", "x-github-delivery": "d1" }), {}).type).toBe("push");
});

test("a webhook listener receives signed events, dedupes, rejects bad signatures and feeds a dataset", async () => {
	const made = await call(connectorSaas, "/fossantir/api/connectors/saas/listeners", "POST", {
		name: "gh hooks",
		provider: "github",
	});
	expect(made.status).toBe(201);
	const listener = await made.json();
	expect(listener.url).toContain(`/fossantir/hooks/${listener.id}`);
	expect(listener.secret).toHaveLength(64);

	const send = (payload: object, delivery: string, secret = listener.secret) => {
		const raw = JSON.stringify(payload);
		return call(saasHooks, `/fossantir/hooks/${listener.id}`, "POST", undefined, {
			"x-hub-signature-256": `sha256=${hmacHex(secret, raw)}`,
			"x-github-event": "push",
			"x-github-delivery": delivery,
		}, raw);
	};

	expect((await send({ ref: "main", repository: { name: "r1" } }, "d1")).status).toBe(200);
	const dup = await send({ ref: "main" }, "d1");
	expect((await dup.json()).duplicate).toBe(true);
	expect((await send({ ref: "dev", repository: { name: "r2" } }, "d2")).status).toBe(200);
	expect((await send({ ref: "x" }, "d3", "wrong")).status).toBe(401);

	const unknown = await call(saasHooks, "/fossantir/hooks/ffff", "POST", undefined, {}, "{}");
	expect(unknown.status).toBe(404);

	const events = await (await call(connectorSaas, `/fossantir/api/connectors/saas/listeners/${listener.id}/events`, "GET")).json();
	expect(events.length).toBe(2);
	expect(events[0].type).toBe("push");

	const created = await call(connectors, "/fossantir/api/connectors", "POST", {
		name: "gh events",
		kind: "webhook-events",
		config: { listenerId: listener.id },
	});
	const { id } = await created.json();
	const synced = await (await call(connectors, `/fossantir/api/connectors/${id}/sync`, "POST")).json();
	expect(synced.result.rowCount).toBe(2);
	const names = schemaOf(synced.result.datasetRid)?.fields.map((f) => f.name);
	expect(names).toContain("payload_repository_name");
	expect(names).toContain("event_type");

	const listed = await (await call(connectorSaas, "/fossantir/api/connectors/saas/listeners", "GET")).json();
	const view = listed.find((l: { id: string }) => l.id === listener.id);
	expect(view.received).toBe(2);
	expect(view.rejected).toBe(1);
	expect(view.secret).toBeUndefined();

	const gone = await call(connectorSaas, `/fossantir/api/connectors/saas/listeners/${listener.id}`, "DELETE");
	expect((await gone.json()).deleted).toBe(true);
	expect((await send({ ref: "x" }, "d9")).status).toBe(404);
});

test("a slack listener answers the url verification challenge and a body limit applies", async () => {
	const made = await (
		await call(connectorSaas, "/fossantir/api/connectors/saas/listeners", "POST", {
			name: "slack",
			provider: "slack",
			secretRef: "env:SAAS_TEST_SECRET",
		})
	).json();
	const raw = JSON.stringify({ type: "url_verification", challenge: "xyz" });
	const ts = String(Math.floor(Date.now() / 1000));
	const res = await call(saasHooks, `/fossantir/hooks/${made.id}`, "POST", undefined, {
		"x-slack-request-timestamp": ts,
		"x-slack-signature": `v0=${hmacHex("whsec_test", `v0:${ts}:${raw}`)}`,
	}, raw);
	expect((await res.json()).challenge).toBe("xyz");
	const big = await call(saasHooks, `/fossantir/hooks/${made.id}`, "POST", undefined, {
		"content-length": "2000000",
	}, "{}");
	expect(big.status).toBe(413);
	const streamed = await call(saasHooks, `/fossantir/hooks/${made.id}`, "POST", undefined, {}, "x".repeat(1_100_000));
	expect(streamed.status).toBe(413);
	const noProvider = await call(connectorSaas, "/fossantir/api/connectors/saas/listeners", "POST", { name: "x", provider: "nope" });
	expect(noProvider.status).toBe(400);
	const literal = await call(connectorSaas, "/fossantir/api/connectors/saas/listeners", "POST", { name: "x", provider: "github", secretRef: "plain" });
	expect(literal.status).toBe(400);
});

test("oauth authorization code flow with pkce stores the refresh token as a credential", async () => {
	const started = await call(connectorSaas, "/fossantir/api/connectors/saas/oauth/start", "POST", {
		source: "hubspot",
		clientId: "cid",
		clientSecret: "env:SAAS_CLIENT_SECRET",
		tokenUrl: `${base}/token`,
		redirectUri: "http://localhost/cb",
	});
	expect(started.status).toBe(200);
	const { authorizeUrl, state } = await started.json();
	const url = new URL(authorizeUrl);
	expect(url.origin).toBe("https://app.hubspot.com");
	expect(url.searchParams.get("code_challenge_method")).toBe("S256");
	expect(url.searchParams.get("state")).toBe(state);

	const bad = await call(connectorSaas, `/fossantir/api/connectors/saas/oauth/callback?code=zzz&state=${state}`, "GET");
	expect(bad.status).toBe(400);
	const replay = await call(connectorSaas, `/fossantir/api/connectors/saas/oauth/callback?code=abc&state=${state}`, "GET");
	expect(replay.status).toBe(400);

	const again = await (
		await call(connectorSaas, "/fossantir/api/connectors/saas/oauth/start", "POST", {
			source: "hubspot",
			clientId: "cid",
			tokenUrl: `${base}/token`,
			redirectUri: "http://localhost/cb",
		})
	).json();
	const done = await call(connectorSaas, `/fossantir/api/connectors/saas/oauth/callback?code=abc&state=${again.state}`, "GET");
	expect(done.status).toBe(200);
	const result = await done.json();
	expect(result.authType).toBe("oauth2-refresh");
	expect(result.refreshTokenRef).toStartWith("cred:connector/oauth-hubspot-");
	const missing = await call(connectorSaas, "/fossantir/api/connectors/saas/oauth/callback", "GET");
	expect(missing.status).toBe(400);
	const refused = await call(connectorSaas, "/fossantir/api/connectors/saas/oauth/callback?error=access_denied", "GET");
	expect(refused.status).toBe(400);
	const noAuthorize = await call(connectorSaas, "/fossantir/api/connectors/saas/oauth/start", "POST", { source: "stripe", clientId: "c" });
	expect(noAuthorize.status).toBe(400);
});

test("exports a dataset to an http endpoint in batches with signing, and reports failures", async () => {
	const created = await (
		await call(connectors, "/fossantir/api/connectors", "POST", {
			name: "export source",
			kind: "inline-rows",
			config: { rows: Array.from({ length: 5 }, (_, i) => ({ id: i + 1, name: `n${i + 1}` })) },
		})
	).json();
	const synced = await (await call(connectors, `/fossantir/api/connectors/${created.id}/sync`, "POST")).json();
	const datasetRid = synced.result.datasetRid;

	const bad = await call(connectorSaas, "/fossantir/api/connectors/saas/exports", "POST", {
		name: "bad",
		datasetRid,
		target: { url: `${base}/sink`, token: "literal" },
	});
	expect(bad.status).toBe(400);

	const made = await call(connectorSaas, "/fossantir/api/connectors/saas/exports", "POST", {
		name: "sink",
		datasetRid,
		target: {
			url: `${base}/sink`,
			authType: "bearer",
			token: "env:SAAS_TEST_TOKEN",
			format: "json-object",
			wrapKey: "records",
			batchSize: 2,
			signingSecret: "env:SAAS_TEST_SECRET",
			backoffMs: 1,
			maxRetries: 1,
		},
	});
	expect(made.status).toBe(201);
	const exp = await made.json();

	received = [];
	const run = await call(connectorSaas, `/fossantir/api/connectors/saas/exports/${exp.id}/run`, "POST");
	expect(run.status).toBe(200);
	const result = await run.json();
	expect(result).toMatchObject({ ok: true, rows: 5, requests: 3, sentRows: 5 });
	expect(received.length).toBe(3);
	const first = received[0];
	expect(first.headers.authorization).toBe("Bearer tok");
	expect(first.headers["x-fossantir-signature"]).toBe(`sha256=${hmacHex("whsec_test", first.body)}`);
	const parsed = JSON.parse(first.body);
	expect(parsed.records.length).toBe(2);
	expect(parsed.count).toBe(2);
	expect(received.map((r) => JSON.parse(r.body).records.length)).toEqual([2, 2, 1]);

	failExport = 10;
	const failed = await call(connectorSaas, `/fossantir/api/connectors/saas/exports/${exp.id}/run`, "POST");
	expect(failed.status).toBe(502);
	expect((await failed.json()).ok).toBe(false);
	failExport = 0;

	const shown = await (await call(connectorSaas, `/fossantir/api/connectors/saas/exports/${exp.id}`, "GET")).json();
	expect(shown.runs.length).toBe(2);
	expect(shown.lastRun.ok).toBe(false);

	const tpl = await (
		await call(connectorSaas, "/fossantir/api/connectors/saas/exports", "POST", {
			name: "template",
			datasetRid,
			target: { url: `${base}/sink`, format: "template", template: '{"text":"row {{id}} is {{name}}"}', backoffMs: 1 },
		})
	).json();
	received = [];
	await call(connectorSaas, `/fossantir/api/connectors/saas/exports/${tpl.id}/run`, "POST");
	expect(received.map((r) => JSON.parse(r.body).text)).toEqual(["row 1 is n1", "row 2 is n2", "row 3 is n3", "row 4 is n4", "row 5 is n5"]);

	const nd = await (
		await call(connectorSaas, "/fossantir/api/connectors/saas/exports", "POST", {
			name: "ndjson",
			datasetRid,
			target: { url: `${base}/sink`, format: "ndjson", batchSize: 10 },
		})
	).json();
	received = [];
	await call(connectorSaas, `/fossantir/api/connectors/saas/exports/${nd.id}/run`, "POST");
	expect(received[0].headers["content-type"]).toBe("application/x-ndjson");
	expect(received[0].body.trim().split("\n").length).toBe(5);

	const del = await call(connectorSaas, `/fossantir/api/connectors/saas/exports/${tpl.id}`, "DELETE");
	expect((await del.json()).deleted).toBe(true);
	const list = await (await call(connectorSaas, "/fossantir/api/connectors/saas/exports", "GET")).json();
	expect(list.find((e: { id: string }) => e.id === tpl.id)).toBeUndefined();
});

test("data connection lists saas sources as source types", async () => {
	const types = await (
		await call(magritteCoordinator, "/magritte-coordinator/api/source-store/sources/types", "GET")
	).json();
	expect(types.github.name).toBe("GitHub");
	expect(types.stripe.description).toContain("customers");
	expect(types.directory).toBeDefined();
});
