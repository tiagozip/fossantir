import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { createUser, tokenByValue } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import oauth, {
	oauth2PublicEndpoint,
	oauth2ScopeDenial,
	oauth2ServiceUser,
	scopeAllows,
} from "../services/multipass-oauth2";
import thirdParty from "../services/third-party-applications";

const owner = await createUser({ username: `oauth-owner-${randomUUID()}` });
const user: CurrentUser = {
	id: owner.id,
	username: owner.username,
	displayName: owner.displayName,
	email: owner.email,
	isAdmin: false,
	roles: [],
	directRoles: [],
	inheritedRoles: [],
};
const redirectUri = "http://localhost:6303/callback";

const asOwner = <T>(work: () => Promise<T>) => userContext.run(user, work);

const createClient = (grantTypes: string[]) =>
	asOwner(async () => {
		const url = new URL(
			"http://localhost/third-party-application-service/api/applications/ri.third-party-applications.main.application.test/clients",
		);
		const response = (await thirdParty.handle({
			req: new Request(url, { method: "POST" }),
			url,
			path: url.pathname,
			method: "POST",
			body: async () => ({ name: "test app", redirectUris: [redirectUri], grantTypes }),
		})) as Response;
		return (await response.json()) as { clientId: string; clientSecret: string };
	});

const token = (form: Record<string, string>, ip = randomUUID()) =>
	oauth2PublicEndpoint(
		new Request("http://localhost/multipass/api/oauth2/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams(form),
		}),
		"/multipass/api/oauth2/token",
		ip,
	) as Promise<Response>;

const authorize = (params: Record<string, string>, decision?: string) =>
	asOwner(async () => {
		const query = new URLSearchParams(params);
		const url = new URL(`http://localhost/multipass/api/oauth2/authorize?${query}`);
		const method = decision ? "POST" : "GET";
		const body = decision ? new URLSearchParams({ ...params, decision }) : undefined;
		return (await oauth.handle({
			req: new Request(url, { method, body }),
			url,
			path: url.pathname,
			method,
			body: async () => undefined,
		})) as Response;
	});

const verifier = "a-long-enough-code-verifier-for-the-pkce-check-1234567890";
const challenge = createHash("sha256").update(verifier).digest("base64url");

test("authorization code with pkce issues a token for the approving user", async () => {
	const { clientId } = await createClient(["AUTHORIZATION_CODE", "REFRESH_TOKEN"]);
	const params = {
		client_id: clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: "S256",
		state: "xyz",
		scope: "api:use-ontologies-read offline_access",
	};
	const consent = await authorize(params);
	expect(consent.headers.get("content-type")).toContain("text/html");
	expect(await consent.text()).toContain("test app");

	const denied = await authorize(params, "deny");
	expect(new URL(denied.headers.get("location") ?? "").searchParams.get("error")).toBe(
		"access_denied",
	);

	const allowed = await authorize(params, "allow");
	expect(allowed.status).toBe(302);
	const back = new URL(allowed.headers.get("location") ?? "");
	expect(back.origin + back.pathname).toBe(redirectUri);
	expect(back.searchParams.get("state")).toBe("xyz");
	const code = back.searchParams.get("code") ?? "";

	const wrongVerifier = await token({
		grant_type: "authorization_code",
		client_id: clientId,
		code,
		redirect_uri: redirectUri,
		code_verifier: "nope",
	});
	expect(wrongVerifier.status).toBe(400);

	const allowedAgain = await authorize(params, "allow");
	const code2 = new URL(allowedAgain.headers.get("location") ?? "").searchParams.get("code") ?? "";
	const issued = await token({
		grant_type: "authorization_code",
		client_id: clientId,
		code: code2,
		redirect_uri: redirectUri,
		code_verifier: verifier,
	});
	expect(issued.status).toBe(200);
	const body = (await issued.json()) as { access_token: string; refresh_token: string };
	expect((await tokenByValue(body.access_token))?.user.id).toBe(owner.id);

	const reused = await token({
		grant_type: "authorization_code",
		client_id: clientId,
		code: code2,
		redirect_uri: redirectUri,
		code_verifier: verifier,
	});
	expect(reused.status).toBe(400);

	const refreshed = await token({
		grant_type: "refresh_token",
		client_id: clientId,
		refresh_token: body.refresh_token,
	});
	expect(refreshed.status).toBe(200);
	const replay = await token({
		grant_type: "refresh_token",
		client_id: clientId,
		refresh_token: body.refresh_token,
	});
	expect(replay.status).toBe(400);
});

test("authorize refuses unregistered redirect uris and unknown clients", async () => {
	const { clientId } = await createClient(["AUTHORIZATION_CODE"]);
	const bad = await authorize({
		client_id: clientId,
		response_type: "code",
		redirect_uri: "https://evil.example.com/callback",
	});
	expect(bad.status).toBe(400);
	expect(bad.headers.get("location")).toBeNull();
	const unknown = await authorize({ client_id: "missing", response_type: "code", redirect_uri: redirectUri });
	expect(unknown.status).toBe(400);
});

test("client credentials act as a per-client service user and need the secret", async () => {
	const { clientId, clientSecret } = await createClient(["CLIENT_CREDENTIALS"]);
	const wrong = await token({
		grant_type: "client_credentials",
		client_id: clientId,
		client_secret: "wrong",
	});
	expect(wrong.status).toBe(401);
	const missing = await token({ grant_type: "client_credentials", client_id: clientId });
	expect(missing.status).toBe(401);
	const issued = await token({
		grant_type: "client_credentials",
		client_id: clientId,
		client_secret: clientSecret,
	});
	expect(issued.status).toBe(200);
	const { access_token } = (await issued.json()) as { access_token: string };
	const serviceUser = oauth2ServiceUser(clientId);
	expect(serviceUser).toBeDefined();
	expect(serviceUser).not.toBe(owner.id);
	const found = await tokenByValue(access_token);
	expect(found?.user.id).toBe(serviceUser);
	expect(found?.user.username).toBe(`oauth2-${clientId}`.replace(/[^A-Za-z0-9._@-]/g, "-").slice(0, 64));
	const again = await token({
		grant_type: "client_credentials",
		client_id: clientId,
		client_secret: clientSecret,
	});
	const second = (await again.json()) as { access_token: string };
	expect((await tokenByValue(second.access_token))?.user.id).toBe(serviceUser);

	const revoked = await oauth2PublicEndpoint(
		new Request("http://localhost/multipass/api/oauth2/revoke_token", {
			method: "POST",
			body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, token: access_token }),
		}),
		"/multipass/api/oauth2/revoke_token",
		randomUUID(),
	);
	expect(revoked?.status).toBe(200);
	expect(await tokenByValue(access_token)).toBeUndefined();

	const { clientId: codeOnly, clientSecret: codeSecret } = await createClient(["AUTHORIZATION_CODE"]);
	const refused = await token({
		grant_type: "client_credentials",
		client_id: codeOnly,
		client_secret: codeSecret,
	});
	expect(refused.status).toBe(400);
});

test("consent is remembered per user and client until new scopes or prompt=consent", async () => {
	const { clientId } = await createClient(["AUTHORIZATION_CODE"]);
	const params = {
		client_id: clientId,
		response_type: "code",
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope: "api:use-ontologies-read",
	};
	expect((await authorize(params)).status).toBe(200);
	expect((await authorize(params, "allow")).status).toBe(302);
	const silent = await authorize(params);
	expect(silent.status).toBe(302);
	expect(new URL(silent.headers.get("location") ?? "").searchParams.get("code")).toBeTruthy();
	const forced = await authorize({ ...params, prompt: "consent" });
	expect(forced.status).toBe(200);
	const wider = await authorize({ ...params, scope: "api:use-ontologies-read api:use-ontologies-write" });
	expect(wider.status).toBe(200);
	expect(await wider.text()).toContain("api:use-ontologies-write");
});

test("scopes limit what an oauth2 access token can call", async () => {
	expect(scopeAllows("", "DELETE", "/compass/api/resources/x")).toBe(true);
	expect(scopeAllows("api:use-ontologies-read", "GET", "/api/v2/ontologies/o/objects/flights")).toBe(true);
	expect(scopeAllows("api:use-ontologies-read", "POST", "/api/v2/ontologies/o/objects/flights/search")).toBe(true);
	expect(scopeAllows("api:use-ontologies-read", "POST", "/api/v2/ontologies/o/metadata")).toBe(true);
	expect(scopeAllows("api:use-ontologies-read", "POST", "/api/v2/ontologies/o/actions/a/apply")).toBe(false);
	expect(scopeAllows("api:use-ontologies-write", "POST", "/api/v2/ontologies/o/actions/a/apply")).toBe(true);
	expect(scopeAllows("api:use-ontologies-read", "GET", "/api/v2/datasets/ri.x")).toBe(false);
	expect(scopeAllows("api:use-sql-queries-read", "POST", "/api/v2/sqlQueries/execute")).toBe(true);
	expect(scopeAllows("api:use-ontologies-read", "POST", "/compass/api/folders")).toBe(false);
	expect(scopeAllows("api:read-data", "POST", "/compass/api/folders")).toBe(false);
	expect(scopeAllows("api:read-data api:write-data", "POST", "/compass/api/folders")).toBe(true);
	expect(scopeAllows("offline_access", "GET", "/api/v2/ontologies")).toBe(false);

	const { clientId, clientSecret } = await createClient(["CLIENT_CREDENTIALS"]);
	const issued = await token({
		grant_type: "client_credentials",
		client_id: clientId,
		client_secret: clientSecret,
		scope: "api:use-ontologies-read",
	});
	const { access_token, scope } = (await issued.json()) as { access_token: string; scope: string };
	expect(scope).toBe("api:use-ontologies-read");
	const tokenId = (await tokenByValue(access_token))?.token.id ?? "";
	expect(oauth2ScopeDenial(tokenId, "GET", "/api/v2/ontologies")).toBeUndefined();
	expect(oauth2ScopeDenial(tokenId, "POST", "/api/v2/ontologies/o/actions/a/apply")).toContain("do not allow");
	expect(oauth2ScopeDenial("not-an-oauth-token", "DELETE", "/compass/api/x")).toBeUndefined();
});
