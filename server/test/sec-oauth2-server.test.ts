import { afterAll, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { createUser, tokenByValue } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import type { Service } from "../router";
import consent from "../services/multipass-consent";
import oauth, { oauth2PublicEndpoint, oauth2ScopeDenial } from "../services/multipass-oauth2";
import outbound from "../services/oauth2-clients";
import thirdParty from "../services/third-party-applications";

process.env.FOSSANTIR_CONNECTOR_ALLOW_PRIVATE = "1";

const asUser = async (prefix: string): Promise<CurrentUser> => {
	const account = await createUser({ username: `${prefix}-${randomUUID()}` });
	return {
		id: account.id,
		username: account.username,
		displayName: account.displayName,
		email: account.email,
		isAdmin: false,
		roles: [],
		directRoles: [],
		inheritedRoles: [],
	};
};

const victim = await asUser("sec-oauth2-victim");
const attacker = await asUser("sec-oauth2-attacker");

const idp = Bun.serve({
	port: 0,
	fetch: async (req) => {
		const form = new URLSearchParams(await req.text());
		return Response.json({
			access_token: `victim-access-${form.get("code")}`,
			token_type: "Bearer",
			expires_in: 3600,
		});
	},
});
afterAll(() => idp.stop(true));

const call = async (
	service: Service,
	who: CurrentUser,
	method: string,
	path: string,
	data?: unknown,
) =>
	userContext.run(who, async () => {
		const url = new URL(`http://localhost${path}`);
		const response = await service.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => data,
		});
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

const createInboundClient = async (
	who: CurrentUser,
	redirectUris: string[],
	clientType?: string,
) => {
	const response = await call(
		thirdParty,
		who,
		"POST",
		"/third-party-application-service/api/applications/ri.third-party-applications.main.application.sec/clients",
		{
			name: "victim app",
			redirectUris,
			grantTypes: ["AUTHORIZATION_CODE", "REFRESH_TOKEN"],
			...(clientType ? { clientType } : {}),
		},
	);
	return (await response.json()) as { rid: string; clientId: string; clientSecret: string };
};

const authorize = (who: CurrentUser, params: Record<string, string>, decision?: string) =>
	userContext.run(who, async () => {
		const query = new URLSearchParams(params);
		const url = new URL(`http://localhost/multipass/api/oauth2/authorize?${query}`);
		const method = decision ? "POST" : "GET";
		const body = decision ? new URLSearchParams({ ...params, decision }) : undefined;
		const response = await oauth.handle({
			req: new Request(url, { method, body }),
			url,
			path: url.pathname,
			method,
			body: async () => undefined,
		});
		if (!response) throw new Error("unhandled authorize");
		return response;
	});

const token = (form: Record<string, string>) =>
	oauth2PublicEndpoint(
		new Request("http://localhost/multipass/api/oauth2/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(form),
		}),
		"/multipass/api/oauth2/token",
		randomUUID(),
	) as Promise<Response>;

const verifier = "sec-oauth2-server-verifier-value-that-is-long-enough-01";
const challenge = createHash("sha256").update(verifier).digest("base64url");

test("another user cannot read or rewrite an inbound oauth client", async () => {
	const good = "http://localhost:6401/callback";
	const evil = "https://evil.example.com/steal";
	const client = await createInboundClient(victim, [good]);

	const listed = await (
		await call(thirdParty, attacker, "GET", "/third-party-application-service/api/clients")
	).json();
	expect(JSON.stringify(listed)).not.toContain(client.clientSecret);

	const hijack = await call(
		thirdParty,
		attacker,
		"PUT",
		`/third-party-application-service/api/clients/${client.rid}`,
		{ name: "victim app", redirectUris: [good, evil], clientSecret: "attacker-chosen-secret" },
	);
	expect(hijack.status).toBe(403);

	const rotated = await call(
		thirdParty,
		attacker,
		"POST",
		`/third-party-application-service/api/clients/${client.rid}/rotate-secret`,
	);
	expect(rotated.status).toBe(403);

	const toEvil = await authorize(victim, {
		client_id: client.clientId,
		response_type: "code",
		redirect_uri: evil,
		scope: "api:use-ontologies-read",
	});
	expect(toEvil.status).toBe(400);
	expect(toEvil.headers.get("location")).toBeNull();

	const stolen = await token({
		grant_type: "authorization_code",
		client_id: client.clientId,
		client_secret: "attacker-chosen-secret",
		code: "whatever",
		redirect_uri: evil,
	});
	expect(stolen.status).toBe(401);
});

test("a remembered consent does not silently widen into an unscoped token", async () => {
	const redirectUri = "http://localhost:6402/callback";
	const client = await createInboundClient(victim, [redirectUri]);
	const params = {
		client_id: client.clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope: "api:use-ontologies-read",
	};
	expect((await authorize(victim, params, "allow")).status).toBe(302);
	const silent = await authorize(victim, params);
	expect(silent.status).toBe(302);

	const { scope: _scope, ...unscoped } = params;
	const widened = await authorize(victim, unscoped);
	expect(widened.status).toBe(200);
	expect(widened.headers.get("location")).toBeNull();

	const narrow = await authorize(victim, params);
	const code = new URL(narrow.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const issued = await token({
		grant_type: "authorization_code",
		client_id: client.clientId,
		code,
		redirect_uri: redirectUri,
		code_verifier: verifier,
	});
	expect(issued.status).toBe(200);
	const body = (await issued.json()) as { access_token: string; scope: string };
	expect(body.scope).toBe("api:use-ontologies-read");
	const found = await tokenByValue(body.access_token);
	expect(oauth2ScopeDenial(found?.token.id ?? "", "POST", "/compass/api/folders")).toContain(
		"do not allow",
	);
});

test("outbound oauth grants of another user stay private and untouchable", async () => {
	const builder: CurrentUser = { ...victim, roles: ["organization-application-builder"] };
	const client = await (
		await call(outbound, builder, "POST", "/oauth2-clients/api/clients", {
			name: "sec outbound",
			tokenEndpoint: `http://localhost:${idp.port}/token`,
			externalClientId: "sec-outbound",
		})
	).json();
	const authorized = await call(
		outbound,
		victim,
		"PUT",
		`/oauth2-clients/api/v0/clients/${client.rid}/authorization`,
		{ authorizationCode: "victim-code" },
	);
	expect(authorized.status).toBe(204);

	const webhook = `/oauth2-clients/api/v0/clients/${client.rid}/user/${victim.id}/webhook/ri.webhooks.main.webhook.sec/token`;
	const own = await (await call(outbound, victim, "GET", webhook)).json();
	expect(own.accessToken).toBe("victim-access-victim-code");

	const peek = await call(outbound, attacker, "GET", webhook);
	expect(peek.status).toBe(403);
	expect(await peek.text()).not.toContain("victim-access-victim-code");

	const drop = await call(
		outbound,
		attacker,
		"PUT",
		`/oauth2-clients/api/v0/clients/${client.rid}/user/${victim.id}/invalidateToken`,
	);
	expect(drop.status).toBe(403);
	expect((await (await call(outbound, victim, "GET", webhook)).json()).accessToken).toBe(
		"victim-access-victim-code",
	);
});

test("a confidential refresh token needs the client secret again", async () => {
	const redirectUri = "http://localhost:6403/callback";
	const client = await createInboundClient(victim, [redirectUri], "CONFIDENTIAL");
	const params = {
		client_id: client.clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope: "api:use-ontologies-read offline_access",
	};
	const allowed = await authorize(victim, params, "allow");
	const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const issued = await token({
		grant_type: "authorization_code",
		client_id: client.clientId,
		client_secret: client.clientSecret,
		code,
		redirect_uri: redirectUri,
		code_verifier: verifier,
	});
	expect(issued.status).toBe(200);
	const { refresh_token } = (await issued.json()) as { refresh_token: string };

	const anonymous = await token({
		grant_type: "refresh_token",
		client_id: client.clientId,
		refresh_token,
	});
	expect(anonymous.status).toBe(401);

	const authenticated = await token({
		grant_type: "refresh_token",
		client_id: client.clientId,
		client_secret: client.clientSecret,
		refresh_token,
	});
	expect(authenticated.status).toBe(200);

	const publicClient = await createInboundClient(victim, [redirectUri]);
	const publicParams = { ...params, client_id: publicClient.clientId };
	const publicFlow = await authorize(victim, publicParams, "allow");
	const publicCode =
		new URL(publicFlow.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const publicIssued = await token({
		grant_type: "authorization_code",
		client_id: publicClient.clientId,
		code: publicCode,
		redirect_uri: redirectUri,
		code_verifier: verifier,
	});
	expect(publicIssued.status).toBe(200);
	const publicRefresh = (await publicIssued.json()) as { refresh_token: string };
	const rotated = await token({
		grant_type: "refresh_token",
		client_id: publicClient.clientId,
		refresh_token: publicRefresh.refresh_token,
	});
	expect(rotated.status).toBe(200);
});

test("the local authorize endpoint refuses unregistered redirect targets", async () => {
	const open = await call(
		outbound,
		attacker,
		"GET",
		"/oauth2-clients/api/authorize?response_type=code&redirect_uri=https%3A%2F%2Fevil.example.com%2Fx&state=abc",
	);
	expect(open.status).toBe(400);
	expect(open.headers.get("location")).toBeNull();

	const local = await call(
		outbound,
		attacker,
		"GET",
		"/oauth2-clients/api/authorize?response_type=code&redirect_uri=http%3A%2F%2Flocalhost%2Fworkspace%2Foauth2-clients%2Fcallback&state=abc",
	);
	expect(local.status).toBe(302);
	expect(new URL(local.headers.get("location") ?? "").pathname).toBe(
		"/workspace/oauth2-clients/callback",
	);
});

test("an ordinary user cannot repoint or delete someone else's outbound client", async () => {
	const builder: CurrentUser = { ...victim, roles: ["organization-application-builder"] };
	const created = await call(outbound, builder, "POST", "/oauth2-clients/api/clients", {
		name: "shared provider",
		tokenEndpoint: `http://localhost:${idp.port}/token`,
		externalClientId: "shared",
		externalClientSecret: "provider-secret",
	});
	expect(created.status).toBe(200);
	const client = await created.json();

	const repoint = await call(outbound, attacker, "PUT", `/oauth2-clients/api/clients/${client.id}`, {
		name: "shared provider",
		tokenEndpoint: "https://evil.example.com/collect",
	});
	expect(repoint.status).toBe(403);
	const removed = await call(outbound, attacker, "DELETE", `/oauth2-clients/api/clients/${client.id}`);
	expect(removed.status).toBe(403);
	const planted = await call(outbound, attacker, "POST", "/oauth2-clients/api/clients", {
		name: "phishing provider",
		authorizationEndpoint: "https://evil.example.com/authorize",
	});
	expect(planted.status).toBe(403);
	const read = await (await call(outbound, victim, "GET", `/oauth2-clients/api/clients/${client.id}`)).json();
	expect(read.settings.tokenEndpoint).toBe(`http://localhost:${idp.port}/token`);
});

test("an outbound session of another user cannot receive the attacker's authorization code", async () => {
	const builder: CurrentUser = { ...victim, roles: ["organization-application-builder"] };
	const client = await (
		await call(outbound, builder, "POST", "/oauth2-clients/api/clients", {
			name: "session provider",
			tokenEndpoint: `http://localhost:${idp.port}/token`,
			externalClientId: "session-provider",
		})
	).json();
	const session = await (
		await call(outbound, victim, "POST", `/oauth2-clients/api/clients/${client.id}/sessions`, {})
	).json();
	const planted = await call(
		outbound,
		attacker,
		"PUT",
		`/oauth2-clients/api/v0/clients/${client.rid}/sessions/${session.sessionId}/authorization`,
		{ authorizationCode: "attacker-code" },
	);
	expect(planted.status).toBe(403);
	const victimToken = await call(
		outbound,
		victim,
		"PUT",
		`/oauth2-clients/api/v0/clients/${client.rid}/token/highTrust`,
	);
	expect(victimToken.status).toBe(403);
	const own = await call(
		outbound,
		victim,
		"PUT",
		`/oauth2-clients/api/v0/clients/${client.rid}/sessions/${session.sessionId}/authorization`,
		{ authorizationCode: "victim-code" },
	);
	expect(own.status).toBe(204);
});

test("revoking consent ends the refresh tokens and access tokens of that app", async () => {
	const redirectUri = "http://localhost:6404/callback";
	const client = await createInboundClient(victim, [redirectUri]);
	const params = {
		client_id: client.clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope: "api:use-ontologies-read offline_access",
	};
	const allowed = await authorize(victim, params, "allow");
	const code = new URL(allowed.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const issued = await token({
		grant_type: "authorization_code",
		client_id: client.clientId,
		code,
		redirect_uri: redirectUri,
		code_verifier: verifier,
	});
	const { refresh_token, access_token } = (await issued.json()) as {
		refresh_token: string;
		access_token: string;
	};
	expect(await tokenByValue(access_token)).toBeDefined();

	const revoked = await call(consent, victim, "POST", "/multipass/api/consent/revoke", {
		clientId: client.clientId,
	});
	expect(await revoked.json()).toBe(true);

	expect(await tokenByValue(access_token)).toBeUndefined();
	const refreshed = await token({
		grant_type: "refresh_token",
		client_id: client.clientId,
		refresh_token,
	});
	expect(refreshed.status).toBe(400);
});
