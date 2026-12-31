import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createUser, deleteToken, findUserByUsername, getUser, listTokens, tokenByValue } from "../lib/accounts";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { consumeRateLimit } from "../lib/rate-limit";
import { json, type Service } from "../router";
import { issueShortLivedToken } from "./multipass";
import { findInboundClient } from "./third-party-applications";

const prefix = "/multipass/api/oauth2";
export const oauth2PublicPaths = [`${prefix}/token`, `${prefix}/revoke_token`];
const accessSeconds = 3600;
const refreshMs = 30 * 24 * 3600 * 1000;
const codeMs = 120_000;

type Code = {
	clientId: string;
	redirectUri: string;
	challenge: string;
	userId: string;
	scope: string;
	expiresAt: number;
};
type Refresh = { clientId: string; userId: string; scope: string; expiresAt: number };

const codes = new Map<string, Code>();
const { map: refreshTokens, save: saveRefresh } = await persistentMap<string, Refresh>(
	"multipass-oauth2",
	"refresh-tokens",
);

export const { map: grants, save: saveGrants } = await persistentMap<string, string[]>(
	"multipass-oauth2",
	"grants",
);
export const { map: consentRequests, save: saveConsentRequests } = await persistentMap<string, { clientId: string; userId: string; requestedScopes: string[]; expiresAt: number; decision?: string }>("multipass-oauth2", "consent-requests");
const { map: tokenScopes, save: saveTokenScopes } = await persistentMap<
	string,
	{ scope: string; expiresAt: number }
>("multipass-oauth2", "token-scopes");
const { map: serviceUsers, save: saveServiceUsers } = await persistentMap<string, string>(
	"multipass-oauth2",
	"service-users",
);

const scopesOf = (scope: string) => scope.split(/\s+/).filter(Boolean);

export const approvalScopes = (requested: string[]) => (requested.length ? requested : ["*"]);

const familyOf = (segment: string) => segment.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

const readPost =
	/\/(search|aggregate|count|load[A-Za-z]*|execute|query|getResults|getStatus|readTable|links|loadLinks|metadata)$/;

const isWrite = (method: string, path: string) =>
	!["GET", "HEAD", "OPTIONS"].includes(method) && !(method === "POST" && readPost.test(path));

export const scopeAllows = (scope: string, method: string, path: string) => {
	const scopes = new Set(scopesOf(scope));
	if (!scopes.size) return true;
	const write = isWrite(method, path);
	if (scopes.has("api:write-data") || (!write && scopes.has("api:read-data"))) return true;
	const family = path.match(/^\/api\/v[12]\/([A-Za-z]+)/)?.[1];
	if (!family) return false;
	const name = familyOf(family);
	const accepted = write
		? [`api:use-${name}-write`, `api:${name}-write`]
		: [`api:use-${name}-read`, `api:${name}-read`, `api:use-${name}-write`, `api:${name}-write`];
	return accepted.some((entry) => scopes.has(entry));
};

export const oauth2ScopeDenial = (tokenId: string, method: string, path: string) => {
	const recorded = tokenScopes.get(tokenId);
	if (!recorded) return undefined;
	if (recorded.expiresAt < Date.now()) return undefined;
	if (scopeAllows(recorded.scope, method, path)) return undefined;
	return `the token's oauth2 scopes (${recorded.scope}) do not allow ${method} ${path}`;
};

const grantKey = (userId: string, clientId: string) => `${userId}:${clientId}`;

export const revokeClientAccess = async (userId: string, clientId: string) => {
	for (const [key, value] of refreshTokens)
		if (value.userId === userId && value.clientId === clientId) refreshTokens.delete(key);
	saveRefresh();
	const tokens = await listTokens(userId);
	for (const entry of tokens) if (entry.clientId === clientId) await deleteToken(entry.id);
};

const serviceUserFor = async (client: { clientId: string; name?: unknown }) => {
	const known = serviceUsers.get(client.clientId);
	const existing = known ? await getUser(known) : undefined;
	if (existing) return existing.status === "active" ? existing.id : undefined;
	const username = `oauth2-${client.clientId}`.replace(/[^A-Za-z0-9._@-]/g, "-").slice(0, 64);
	const user =
		(await findUserByUsername(username)) ??
		(await createUser({
			username,
			displayName: `${String(client.name ?? client.clientId)} (service user)`,
		}));
	serviceUsers.set(client.clientId, user.id);
	saveServiceUsers();
	return user.status === "active" ? user.id : undefined;
};

export const oauth2ServiceUser = (clientId: string) => serviceUsers.get(clientId);

const digest = (value: string) => createHash("sha256").update(value).digest("base64url");
const opaque = () => randomBytes(32).toString("base64url");

const oauthError = (error: string, description: string, status = 400) =>
	json({ error, error_description: description }, { status });

const sameSecret = (given: string, expected: string) => {
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
};

const redirectUrisOf = (client: { redirectUris?: unknown }) =>
	Array.isArray(client.redirectUris)
		? client.redirectUris.filter((uri): uri is string => typeof uri === "string")
		: [];

const isConfidential = (client: { clientType?: unknown }) => client.clientType === "CONFIDENTIAL";

const grantsOf = (client: { grantTypes?: unknown; clientSecret?: string }) =>
	Array.isArray(client.grantTypes)
		? client.grantTypes.map((grant) => String(grant).toUpperCase())
		: ["AUTHORIZATION_CODE"];

const issue = async (
	userId: string,
	clientId: string,
	scope: string,
	withRefresh: boolean,
) => {
	const user = await getUser(userId);
	if (!user || user.status !== "active") return oauthError("invalid_grant", "the user is not active");
	const token = await issueShortLivedToken(
		`oauth2 ${clientId}`,
		accessSeconds,
		userId,
		clientId,
	);
	if (scopesOf(scope).length) {
		const now = Date.now();
		for (const [key, value] of tokenScopes) if (value.expiresAt < now) tokenScopes.delete(key);
		tokenScopes.set(token.id, { scope, expiresAt: now + accessSeconds * 1000 });
		saveTokenScopes();
	}
	const refresh = withRefresh ? opaque() : undefined;
	if (refresh) {
		refreshTokens.set(digest(refresh), {
			clientId,
			userId,
			scope,
			expiresAt: Date.now() + refreshMs,
		});
		saveRefresh();
	}
	return json(
		{
			access_token: token.accessToken,
			token_type: "bearer",
			expires_in: accessSeconds,
			scope,
			...(refresh ? { refresh_token: refresh } : {}),
		},
		{ headers: { "cache-control": "no-store" } },
	);
};

const clientFromRequest = (form: URLSearchParams, req: Request) => {
	const basic = req.headers.get("authorization")?.match(/^Basic\s+(.+)$/i)?.[1];
	const [basicId, basicSecret] = basic
		? Buffer.from(basic, "base64").toString().split(":")
		: [];
	const clientId = form.get("client_id") ?? (basicId ? decodeURIComponent(basicId) : "");
	const secret =
		form.get("client_secret") ?? (basicSecret ? decodeURIComponent(basicSecret) : undefined);
	return { client: findInboundClient(clientId), clientId, secret };
};

const tokenGrant = async (req: Request) => {
	const form = new URLSearchParams(await req.text());
	const { client, clientId, secret } = clientFromRequest(form, req);
	if (!client) return oauthError("invalid_client", "unknown client", 401);
	if (secret !== undefined && !sameSecret(secret, client.clientSecret))
		return oauthError("invalid_client", "wrong client secret", 401);
	const grant = form.get("grant_type");
	if (
		isConfidential(client) &&
		secret === undefined &&
		(grant === "refresh_token" || grant === "authorization_code")
	)
		return oauthError("invalid_client", "this client must authenticate with its secret", 401);
	if (grant === "client_credentials") {
		if (secret === undefined)
			return oauthError("invalid_client", "client_credentials needs the client secret", 401);
		if (!grantsOf(client).includes("CLIENT_CREDENTIALS"))
			return oauthError("unauthorized_client", "client_credentials is not enabled for this client");
		const serviceUser = await serviceUserFor(client);
		if (!serviceUser) return oauthError("invalid_client", "the client's service user is disabled");
		return issue(serviceUser, clientId, form.get("scope") ?? "", false);
	}
	if (grant === "authorization_code") {
		const code = codes.get(form.get("code") ?? "");
		codes.delete(form.get("code") ?? "");
		if (!code || code.expiresAt < Date.now() || code.clientId !== clientId)
			return oauthError("invalid_grant", "unknown or expired code");
		if (code.redirectUri !== form.get("redirect_uri"))
			return oauthError("invalid_grant", "redirect_uri does not match");
		const verifier = form.get("code_verifier");
		if (code.challenge ? !verifier || digest(verifier) !== code.challenge : secret === undefined)
			return oauthError("invalid_grant", "code_verifier does not match");
		return issue(code.userId, clientId, code.scope, code.scope.includes("offline_access"));
	}
	if (grant === "refresh_token") {
		const key = digest(form.get("refresh_token") ?? "");
		const stored = refreshTokens.get(key);
		if (!stored || stored.expiresAt < Date.now() || stored.clientId !== clientId)
			return oauthError("invalid_grant", "unknown or expired refresh token");
		refreshTokens.delete(key);
		saveRefresh();
		return issue(stored.userId, clientId, stored.scope, true);
	}
	return oauthError("unsupported_grant_type", `grant_type ${grant ?? "missing"} is not supported`);
};

const revoke = async (req: Request) => {
	const form = new URLSearchParams(await req.text());
	const { client, clientId, secret } = clientFromRequest(form, req);
	if (!client) return oauthError("invalid_client", "unknown client", 401);
	if (secret !== undefined && !sameSecret(secret, client.clientSecret))
		return oauthError("invalid_client", "wrong client secret", 401);
	const value = form.get("token") ?? "";
	const refreshKey = digest(value);
	if (refreshTokens.get(refreshKey)?.clientId === clientId) {
		refreshTokens.delete(refreshKey);
		saveRefresh();
	}
	const found = await tokenByValue(value).catch(() => undefined);
	if (found?.token.clientId === clientId) await deleteToken(found.token.id);
	return new Response(null, { status: 200 });
};

export const oauth2PublicEndpoint = async (req: Request, path: string, ip: string) => {
	if (!oauth2PublicPaths.includes(path)) return undefined;
	if (req.method !== "POST") return oauthError("invalid_request", "use POST", 405);
	const limited = consumeRateLimit("auth", `oauth2:${ip}`);
	if (!limited.allowed)
		return json(
			{ error: "slow_down", error_description: "too many requests" },
			{ status: 429, headers: { "retry-after": String(limited.retryAfterSeconds) } },
		);
	return path.endsWith("/token") ? tokenGrant(req) : revoke(req);
};

const escapeHtml = (text: string) =>
	text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const consentPage = (params: URLSearchParams, appName: string) => {
	const fields = [...params]
		.map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
		.join("");
	const scopes = scopesOf(params.get("scope") ?? "");
	const scopeList = scopes.length
		? `<p>It asks for ${scopes.map((scope) => `<code>${escapeHtml(scope)}</code>`).join(", ")}.</p>`
		: "";
	const host = escapeHtml(new URL(params.get("redirect_uri") ?? "").host);
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Authorize ${escapeHtml(appName)}</title><style>:root{color-scheme:light dark;font-family:system-ui,sans-serif}body{margin:0;display:grid;place-items:center;min-height:100vh;background:Canvas;color:CanvasText}main{max-width:360px;padding:16px}p{line-height:1.5}form{display:flex;gap:8px}button{font:inherit;padding:6px 14px;border-radius:4px;border:1px solid GrayText;background:ButtonFace;color:ButtonText;cursor:pointer}button[value=allow]{background:#2d72d2;border-color:#2d72d2;color:#fff}</style></head><body><main><h1>Authorize ${escapeHtml(appName)}</h1><p>${escapeHtml(appName)} wants to act as ${escapeHtml(currentUser().displayName || currentUser().username)} and will be sent back to ${host}.</p>${scopeList}<form method="post">${fields}<button name="decision" value="allow">Allow</button><button name="decision" value="deny">Deny</button></form></main></body></html>`,
		{
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
			},
		},
	);
};

const authorize = async (params: URLSearchParams, decision?: string) => {
	const client = findInboundClient(params.get("client_id") ?? "");
	if (!client) return oauthError("invalid_client", "unknown client");
	const redirectUri = params.get("redirect_uri") ?? "";
	if (!redirectUrisOf(client).includes(redirectUri))
		return oauthError("invalid_request", "redirect_uri is not registered for this client");
	const back = new URL(redirectUri);
	const state = params.get("state");
	if (state) back.searchParams.set("state", state);
	if (params.get("response_type") !== "code") {
		back.searchParams.set("error", "unsupported_response_type");
		return Response.redirect(back.href, 302);
	}
	if (!grantsOf(client).includes("AUTHORIZATION_CODE")) {
		back.searchParams.set("error", "unauthorized_client");
		return Response.redirect(back.href, 302);
	}
	const challenge = params.get("code_challenge") ?? "";
	if (challenge && params.get("code_challenge_method") !== "S256") {
		back.searchParams.set("error", "invalid_request");
		back.searchParams.set("error_description", "only S256 code challenges are supported");
		return Response.redirect(back.href, 302);
	}
	const userId = currentUser().id;
	const requested = scopesOf(params.get("scope") ?? "");
	const granted = new Set(grants.get(grantKey(userId, client.clientId)));
	const remembered =
		grants.has(grantKey(userId, client.clientId)) &&
		params.get("prompt") !== "consent" &&
		approvalScopes(requested).every((scope) => granted.has(scope));
	const choice = decision ?? (remembered ? "allow" : undefined);
	if (choice === undefined) {
		const consentRequestId = opaque();
		const now = Date.now();
		for (const [id, request] of consentRequests) if (request.expiresAt <= now) consentRequests.delete(id);
		consentRequests.set(consentRequestId, { clientId: client.clientId, userId, requestedScopes: requested, expiresAt: now + 10 * 60_000 });
		await saveConsentRequests();
		const response = consentPage(params, String(client.displayName ?? client.name ?? client.clientId));
		response.headers.set("x-consent-request-id", consentRequestId);
		return response;
	}
	if (choice !== "allow") {
		back.searchParams.set("error", "access_denied");
		return Response.redirect(back.href, 302);
	}
	if (decision === "allow") {
		grants.set(grantKey(userId, client.clientId), [
			...new Set([...granted, ...approvalScopes(requested)]),
		]);
		saveGrants();
	}
	const code = opaque();
	codes.set(code, {
		clientId: client.clientId,
		redirectUri,
		challenge,
		userId,
		scope: params.get("scope") ?? "",
		expiresAt: Date.now() + codeMs,
	});
	for (const [key, value] of codes) if (value.expiresAt < Date.now()) codes.delete(key);
	back.searchParams.set("code", code);
	return Response.redirect(back.href, 302);
};

const svc: Service = {
	name: "multipass-oauth2",
	prefix,
	handle: async ({ path, method, url, req }) => {
		if (path !== `${prefix}/authorize`) return undefined;
		if (method === "GET") return authorize(url.searchParams);
		if (method !== "POST") return undefined;
		const form = new URLSearchParams(await req.text());
		return authorize(form, form.get("decision") ?? "deny");
	},
};

export default svc;
