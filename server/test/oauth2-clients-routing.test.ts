import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_r13_screen_oauth2_clients_test");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "admin", displayName: "Admin", password: "admin password 1" }),
	});
	cookie = (await login(origin, "admin", "admin password 1")).cookie;
}, 180_000);

afterAll(async () => {
	if (server) await server.stop();
});

test("the bare oauth route opens the native standalone clients tab with stored clients", async () => {
	const headers = { cookie, origin, "content-type": "application/json" };
	const created = await fetch(`${origin}/multipass/api/clients`, {
		method: "POST",
		headers,
		body: JSON.stringify({ displayName: "Local standalone client" }),
	});
	expect(created.status).toBe(200);
	const client = await created.json();
	for (const suffix of ["", "/"]) {
		const response = await fetch(`${origin}/workspace/oauth2-clients${suffix}`, {
			headers: { cookie }, redirect: "manual",
		});
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(`${origin}/workspace/developer-console/?tab=standalone-oauth-clients`);
	}
	const response = await fetch(`${origin}/graphql-gateway/api/bulk`, {
		method: "POST",
		headers,
		body: JSON.stringify({ requests: [{ name: "GenericApplicationsQuery", variables: {} }] }),
	});
	expect(response.status).toBe(200);
	const payload = JSON.parse((await response.text()).trim().replace(/^data:\s*/, ""));
	expect(payload.data.me.organization.availableClients).toContainEqual(expect.objectContaining({
		id: client.clientId,
		name: "Local standalone client",
		description: "",
		hasThirdPartyApplication: false,
		organization: expect.objectContaining({
			marking: expect.objectContaining({ name: "fossantir" }),
		}),
	}));
	expect(JSON.stringify(payload)).not.toContain(client.clientSecret);
});

test("outbound clients and sessions are routed to the oauth2 service", async () => {
	const headers = { cookie, origin, "content-type": "application/json" };
	const response = await fetch(`${origin}/oauth2-clients/api/clients`, {
		method: "POST",
		headers,
		body: JSON.stringify({ name: "provider", externalClientSecret: "private" }),
	});
	expect(response.status).toBe(200);
	const client = await response.json();
	expect(client.id).toBeString();
	expect(client.settings.hasExternalClientSecret).toBe(true);
	expect(JSON.stringify(client)).not.toContain("private");

	const session = await fetch(`${origin}/oauth2-clients/api/clients/${client.id}/sessions`, {
		method: "POST",
		headers,
		body: "{}",
	});
	expect(session.status).toBe(200);
	const body = await session.json();
	expect(body.clientRid).toBe(client.rid);
	expect(new URL(body.authorizationUri).searchParams.get("state")).toBe(body.state);
	const redirect = await fetch(`${origin}/workspace/oauth2-clients?code=abc&state=xyz`, {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});
	expect(redirect.status).toBe(302);
	expect(new URL(redirect.headers.get("location") ?? "").search).toBe("?code=abc&state=xyz");
});

test("approved authorization redirects into a callback with a persisted usable grant", async () => {
	const headers = { cookie, origin, "content-type": "application/json" };
	const callback = `${origin}/workspace/oauth2-clients`;
	const applicationResponse = await fetch(`${origin}/third-party-application-service/api/applications`, {
		method: "POST",
		headers,
		body: JSON.stringify({ name: "HTTP callback test" }),
	});
	expect(applicationResponse.status).toBe(200);
	const application = await applicationResponse.json();
	const inboundResponse = await fetch(`${origin}/third-party-application-service/api/applications/${application.rid}/clients`, {
		method: "POST",
		headers,
		body: JSON.stringify({ name: "HTTP callback test", redirectUris: [callback] }),
	});
	expect(inboundResponse.status).toBe(200);
	const inbound = await inboundResponse.json();
	const outboundResponse = await fetch(`${origin}/oauth2-clients/api/clients`, {
		method: "POST",
		headers,
		body: JSON.stringify({
			name: "HTTP callback test",
			redirectUris: [callback],
			authorizationEndpoint: `${origin}/multipass/api/oauth2/authorize`,
			tokenEndpoint: `${origin}/multipass/api/oauth2/token`,
			externalClientId: inbound.clientId,
			externalClientSecret: inbound.clientSecret,
			scopes: ["api:use-ontologies-read"],
		}),
	});
	expect(outboundResponse.status).toBe(200);
	const outbound = await outboundResponse.json();
	const sessionResponse = await fetch(`${origin}/oauth2-clients/api/clients/${outbound.id}/sessions`, {
		method: "POST",
		headers,
		body: "{}",
	});
	expect(sessionResponse.status).toBe(200);
	const session = await sessionResponse.json();
	const initialStatesResponse = await fetch(`${origin}/oauth2-clients/api/v0/clients/states/forUser`, {
		method: "PUT",
		headers,
		body: JSON.stringify({ clientRids: [outbound.rid] }),
	});
	expect(initialStatesResponse.status).toBe(200);
	expect((await initialStatesResponse.json()).values[0].isAuthorized).toBe(false);
	const authorization = new URL(session.authorizationUri);
	const consent = await fetch(authorization, { headers: { cookie }, redirect: "manual" });
	expect(consent.status).toBe(200);
	expect(await consent.text()).toContain("Authorize HTTP callback test");
	authorization.searchParams.set("decision", "allow");
	const approved = await fetch(authorization, {
		method: "POST",
		headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
		body: authorization.searchParams,
		redirect: "manual",
	});
	expect(approved.status).toBe(302);
	const landing = new URL(approved.headers.get("location") ?? "");
	expect(landing.pathname).toBe("/workspace/oauth2-clients");
	expect(landing.searchParams.get("state")).toBe(session.state);
	const htmlRedirect = await fetch(landing, { headers: { cookie, accept: "text/html" }, redirect: "manual" });
	expect(htmlRedirect.status).toBe(302);
	expect(new URL(htmlRedirect.headers.get("location") ?? "").search).toBe(landing.search);
	const exchanged = await fetch(`${origin}/oauth2-clients/api/v0/clients/${outbound.rid}/sessions/${session.sessionId}/authorization`, {
		method: "PUT",
		headers,
		body: JSON.stringify({ authorizationCode: landing.searchParams.get("code") }),
	});
	expect(exchanged.status).toBe(204);
	const statesResponse = await fetch(`${origin}/oauth2-clients/api/v0/clients/states/forUser`, {
		method: "PUT",
		headers,
		body: JSON.stringify({ clientRids: [outbound.rid] }),
	});
	expect(statesResponse.status).toBe(200);
	const states = await statesResponse.json();
	expect(states.values[0].isAuthorized).toBe(true);
	const tokenResponse = await fetch(`${origin}/oauth2-clients/api/v0/clients/${outbound.rid}/token/highTrust`, {
		method: "PUT",
		headers,
		body: "{}",
	});
	expect(tokenResponse.status).toBe(200);
	const token = await tokenResponse.json();
	const ontologyResponse = await fetch(`${origin}/api/v2/ontologies`, {
		headers: { authorization: `Bearer ${token.accessToken}` },
	});
	expect(ontologyResponse.status).toBe(200);
	expect((await ontologyResponse.json()).data.length).toBeGreaterThan(0);
	const replay = await fetch(`${origin}/oauth2-clients/api/v0/clients/${outbound.rid}/sessions/${session.sessionId}/authorization`, {
		method: "PUT",
		headers,
		body: JSON.stringify({ authorizationCode: landing.searchParams.get("code") }),
	});
	expect(replay.status).toBe(502);
	const replayError = await replay.json();
	expect(replayError.errorName).toBe("Oauth2ClientTokensService:Oauth2FlowFailed");
	expect(replayError.parameters).toBeObject();
	const deniedAuthorization = new URL(session.authorizationUri);
	deniedAuthorization.searchParams.set("decision", "deny");
	const denied = await fetch(deniedAuthorization, {
		method: "POST",
		headers: { cookie, origin, "content-type": "application/x-www-form-urlencoded" },
		body: deniedAuthorization.searchParams,
		redirect: "manual",
	});
	expect(denied.status).toBe(302);
	const deniedCallback = new URL(denied.headers.get("location") ?? "");
	expect(deniedCallback.searchParams.get("error")).toBe("access_denied");
	expect(deniedCallback.searchParams.get("state")).toBe(session.state);
	expect(deniedCallback.searchParams.has("code")).toBe(false);
	const deniedRedirect = await fetch(deniedCallback, {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});
	expect(deniedRedirect.status).toBe(302);
	expect(new URL(deniedRedirect.headers.get("location") ?? "").search).toBe(deniedCallback.search);
});
