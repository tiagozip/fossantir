import { createHash, randomBytes } from "node:crypto";
import { assertPublicTarget } from "./connector-rest";
import { getCredential, putCredential } from "./credentials";
import { signJwt } from "./saas-signing";

export type Grant = "client_credentials" | "refresh_token";

export type TokenRequest = {
	tokenUrl: string;
	clientId: string;
	clientSecret?: string;
	scope?: string;
	grant: Grant;
	refreshToken?: string;
	clientAuth?: "body" | "basic";
	extra?: Record<string, string>;
	timeoutMs?: number;
};

type Cached = { accessToken: string; expiresAt: number; refreshToken?: string };

type TokenResponse = {
	accessToken: string;
	expiresIn: number;
	refreshToken?: string;
	raw: Record<string, unknown>;
};

const SKEW_MS = 60_000;
const ROTATED_SCOPE = "saas-oauth-rotated";
const cache = new Map<string, Cached>();
const inflight = new Map<string, Promise<string>>();

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

const keyOf = (req: TokenRequest) =>
	sha(
		[
			req.tokenUrl,
			req.clientId,
			req.grant,
			req.scope ?? "",
			req.refreshToken ?? "",
		].join("|"),
	);

export class OAuthError extends Error {}

const callTokenEndpoint = async (
	tokenUrl: string,
	form: Record<string, string>,
	options: {
		clientId: string;
		clientSecret?: string;
		clientAuth?: "body" | "basic";
		timeoutMs?: number;
	},
): Promise<TokenResponse> => {
	await assertPublicTarget(tokenUrl);
	const headers: Record<string, string> = {
		accept: "application/json",
		"content-type": "application/x-www-form-urlencoded",
	};
	const params = new URLSearchParams(form);
	if (options.clientAuth === "basic")
		headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(options.clientId)}:${encodeURIComponent(options.clientSecret ?? "")}`).toString("base64")}`;
	else if (options.clientId) {
		params.set("client_id", options.clientId);
		if (options.clientSecret) params.set("client_secret", options.clientSecret);
	}
	const res = await fetch(tokenUrl, {
		method: "POST",
		headers,
		body: params.toString(),
		redirect: "manual",
		signal: AbortSignal.timeout(options.timeoutMs ?? 15000),
	});
	const text = await res.text();
	let body: Record<string, unknown> = {};
	try {
		body = JSON.parse(text) as Record<string, unknown>;
	} catch {
		body = Object.fromEntries(new URLSearchParams(text));
	}
	if (!res.ok || typeof body.access_token !== "string") {
		const reason = String(
			body.error_description ?? body.error ?? `status ${res.status}`,
		);
		throw new OAuthError(`oauth token request failed: ${reason}`);
	}
	return {
		accessToken: body.access_token,
		expiresIn: Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600,
		refreshToken:
			typeof body.refresh_token === "string" ? body.refresh_token : undefined,
		raw: body,
	};
};

export const accessToken = async (req: TokenRequest, force = false) => {
	if (!req.tokenUrl) throw new OAuthError("tokenUrl is required for oauth2");
	if (!req.clientId) throw new OAuthError("clientId is required for oauth2");
	if (req.grant === "refresh_token" && !req.refreshToken)
		throw new OAuthError("refreshToken is required for oauth2-refresh");
	const key = keyOf(req);
	const cached = cache.get(key);
	if (!force && cached && cached.expiresAt - SKEW_MS > Date.now())
		return cached.accessToken;
	const pending = inflight.get(key);
	if (pending) return pending;
	const run = (async () => {
		const form: Record<string, string> = {
			grant_type: req.grant,
			...(req.extra ?? {}),
		};
		if (req.scope) form.scope = req.scope;
		const rotated =
			cached?.refreshToken ?? getCredential<string>(ROTATED_SCOPE, key);
		let used = req.refreshToken ?? "";
		let token: TokenResponse;
		if (req.grant === "refresh_token") {
			used = rotated ?? used;
			form.refresh_token = used;
			try {
				token = await callTokenEndpoint(req.tokenUrl, form, req);
			} catch (e) {
				if (!rotated || rotated === req.refreshToken) throw e;
				used = req.refreshToken ?? "";
				form.refresh_token = used;
				token = await callTokenEndpoint(req.tokenUrl, form, req);
			}
		} else token = await callTokenEndpoint(req.tokenUrl, form, req);
		if (token.refreshToken && token.refreshToken !== used)
			await putCredential(ROTATED_SCOPE, key, token.refreshToken).catch(
				() => undefined,
			);
		cache.set(key, {
			accessToken: token.accessToken,
			expiresAt: Date.now() + token.expiresIn * 1000,
			refreshToken:
				token.refreshToken ?? cached?.refreshToken ?? req.refreshToken,
		});
		return token.accessToken;
	})().finally(() => inflight.delete(key));
	inflight.set(key, run);
	return run;
};

export const invalidateToken = (req: TokenRequest) => {
	const cached = cache.get(keyOf(req));
	if (cached) cached.expiresAt = 0;
};

export const rotatedRefreshToken = (req: TokenRequest) =>
	cache.get(keyOf(req))?.refreshToken;

export const forgetTokens = () => {
	jwtCache.clear();
	cache.clear();
	inflight.clear();
};

type Pending = {
	kind: string;
	tokenUrl: string;
	clientId: string;
	clientSecret?: string;
	clientAuth?: "body" | "basic";
	redirectUri: string;
	verifier?: string;
	expiresAt: number;
	extra?: Record<string, string>;
};

const STATE_TTL_MS = 10 * 60_000;
const pendingStates = new Map<string, Pending>();

const b64url = (buf: Buffer) =>
	buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export type AuthCodeStart = {
	kind: string;
	authorizeUrl: string;
	tokenUrl: string;
	clientId: string;
	clientSecret?: string;
	clientAuth?: "body" | "basic";
	redirectUri: string;
	scope?: string;
	pkce?: boolean;
	authorizeParams?: Record<string, string>;
	tokenParams?: Record<string, string>;
};

export const startAuthCode = (input: AuthCodeStart) => {
	if (!input.authorizeUrl || !input.tokenUrl)
		throw new OAuthError("authorizeUrl and tokenUrl are required");
	if (!input.clientId) throw new OAuthError("clientId is required");
	if (!input.redirectUri) throw new OAuthError("redirectUri is required");
	const now = Date.now();
	for (const [key, value] of pendingStates)
		if (value.expiresAt < now) pendingStates.delete(key);
	const state = b64url(randomBytes(24));
	const verifier = input.pkce === false ? undefined : b64url(randomBytes(48));
	pendingStates.set(state, {
		kind: input.kind,
		tokenUrl: input.tokenUrl,
		clientId: input.clientId,
		clientSecret: input.clientSecret,
		clientAuth: input.clientAuth,
		redirectUri: input.redirectUri,
		verifier,
		expiresAt: now + STATE_TTL_MS,
		extra: input.tokenParams,
	});
	const url = new URL(input.authorizeUrl);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", input.clientId);
	url.searchParams.set("redirect_uri", input.redirectUri);
	url.searchParams.set("state", state);
	if (input.scope) url.searchParams.set("scope", input.scope);
	if (verifier) {
		url.searchParams.set(
			"code_challenge",
			b64url(createHash("sha256").update(verifier).digest()),
		);
		url.searchParams.set("code_challenge_method", "S256");
	}
	for (const [k, v] of Object.entries(input.authorizeParams ?? {}))
		url.searchParams.set(k, v);
	return { state, authorizeUrl: url.toString() };
};

export const finishAuthCode = async (state: string, code: string) => {
	const pending = pendingStates.get(state);
	if (!pending || pending.expiresAt < Date.now())
		throw new OAuthError("unknown or expired oauth state");
	pendingStates.delete(state);
	const form: Record<string, string> = {
		grant_type: "authorization_code",
		code,
		redirect_uri: pending.redirectUri,
		...(pending.extra ?? {}),
	};
	if (pending.verifier) form.code_verifier = pending.verifier;
	const token = await callTokenEndpoint(pending.tokenUrl, form, pending);
	return {
		kind: pending.kind,
		accessToken: token.accessToken,
		refreshToken: token.refreshToken,
		expiresIn: token.expiresIn,
		tokenUrl: pending.tokenUrl,
		clientId: pending.clientId,
	};
};

export const pendingStateCount = () => pendingStates.size;

export type JwtRequest = {
	tokenUrl: string;
	issuer: string;
	privateKey: string;
	keyId?: string;
	scope?: string;
	audience?: string;
	subject?: string;
	lifetimeSeconds?: number;
	timeoutMs?: number;
};

const jwtCache = new Map<string, Cached>();

export const jwtAccessToken = async (req: JwtRequest, force = false) => {
	if (!req.tokenUrl) throw new OAuthError("tokenUrl is required for jwt-bearer");
	if (!req.issuer || !req.privateKey)
		throw new OAuthError("a client email and private key are required for jwt-bearer");
	const key = sha(
		[req.tokenUrl, req.issuer, req.scope ?? "", req.subject ?? ""].join("|"),
	);
	const cached = jwtCache.get(key);
	if (!force && cached && cached.expiresAt - SKEW_MS > Date.now())
		return cached.accessToken;
	const now = Math.floor(Date.now() / 1000);
	const claims: Record<string, unknown> = {
		iss: req.issuer,
		aud: req.audience || req.tokenUrl,
		iat: now,
		exp: now + (req.lifetimeSeconds ?? 3600),
	};
	if (req.scope) claims.scope = req.scope;
	if (req.subject) claims.sub = req.subject;
	let assertion: string;
	try {
		assertion = signJwt({ privateKey: req.privateKey, claims, keyId: req.keyId });
	} catch {
		throw new OAuthError("could not sign the jwt, check the private key");
	}
	const token = await callTokenEndpoint(
		req.tokenUrl,
		{
			grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
			assertion,
		},
		{ clientId: "", timeoutMs: req.timeoutMs },
	);
	jwtCache.set(key, {
		accessToken: token.accessToken,
		expiresAt: Date.now() + token.expiresIn * 1000,
	});
	return token.accessToken;
};

export const invalidateJwt = () => {
	for (const c of jwtCache.values()) c.expiresAt = 0;
};
