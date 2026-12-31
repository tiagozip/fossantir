import { randomBytes } from "node:crypto";
import { join } from "node:path";
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
} from "@simplewebauthn/server";
import * as oauth from "oauth4webapi";
import Cap from "@cap.js/server";
import { renderSVG } from "uqr";
import { kvGet, pg } from "../db";
import {
	beginTwoFactor,
	checkTwoFactor,
	finishTwoFactor,
	newTwoFactorRecovery,
	resetTwoFactor,
	TwoFactorError,
	twoFactorStatus,
} from "../services/twofamanager";
import { invitationAcceptance } from "../services/email-invitations";
import { finishSaml, startSaml } from "./saml-login";
import { auditLogin } from "./audit";
import { avatarUrl, syncPictureClaim } from "./avatars";
import {
	AccountError,
	addMember,
	refreshPrincipals,
	removeMember,
	asCurrent,
	createSession,
	checkPassword,
	createUser,
	deletePasskey,
	deleteOtherUserSessions,
	deleteSession,
	deleteUserSessionByPrefix,
	findOidcIdentity,
	findUserByEmail,
	findUserByUsername,
	getPasskey,
	getProvider,
	getUser,
	importLegacyTokens,
	isMethodEnabled,
	linkOidcIdentity,
	listProviders,
	listSessions,
	type OidcConfig,
	passkeysFor,
	providerSecret,
	savePasskey,
	setPassword,
	sha256,
	touchPasskey,
	type User,
	userCount,
	verifyPassword,
} from "./accounts";
import {
	authenticate,
	clearCookies,
	clientIp,
	cookieHeader,
	isSecure,
	publicOrigin,
	readCookie,
	SESSION_COOKIE,
	sessionCookie,
} from "./auth";
import { LEGACY_USER_ID } from "./current-user";
import { consumeRateLimit, rateLimitResponse } from "./rate-limit";
import { bundleOf } from "./webapps";
import { loginFooter, loginLogo } from "./workspace-settings-store";

type Server = { requestIP: (r: Request) => { address: string } | null };

const CHALLENGE_COOKIE = "FOSSANTIR_CHALLENGE";
const OIDC_COOKIE = "FOSSANTIR_OIDC";
const WINDOW_MS = 10 * 60 * 1000;
const IP_LIMIT = Number(process.env.FOSSANTIR_LOGIN_IP_LIMIT ?? 30);
const USER_LIMIT = Number(process.env.FOSSANTIR_LOGIN_USER_LIMIT ?? 8);

const failures = new Map<string, { count: number; resetAt: number }>();
const challenges = new Map<
	string,
	{ challenge: string; userId?: string; expiresAt: number }
>();
const oidcStates = new Map<
	string,
	{
		providerId: string;
		verifier: string;
		nonce: string;
		returnTo: string;
		expiresAt: number;
		reauth?: { id: string; userId: string };
	}
>();
const exitSignals = ["SIGINT", "SIGTERM", "SIGQUIT"] as const;
const exitHandlersBefore = new Map(exitSignals.map((signal) => [signal, new Set(process.listeners(signal))]));
const cap = new Cap({ noFSState: true });
for (const signal of exitSignals)
	for (const listener of process.listeners(signal))
		if (!exitHandlersBefore.get(signal)?.has(listener)) process.off(signal, listener);
const capDifficulty = Number(process.env.FOSSANTIR_CAP_DIFFICULTY ?? 4);
const capSkipped = process.env.FOSSANTIR_CAP_DISABLED === "1" && process.env.NODE_ENV !== "production";
const capWasm: Record<string, string> = {
	"cap_wasm_bg.wasm": join(import.meta.dir, "..", "..", "node_modules", "@cap.js", "wasm", "browser", "cap_wasm_bg.wasm"),
	"hashwx.wasm": join(import.meta.dir, "..", "..", "node_modules", "@cap.js", "wasm", "browser", "hashwx.wasm"),
};

const TWO_FACTOR_COOKIE = "FOSSANTIR_2FA";
const twoFactorPending = new Map<
	string,
	{
		userId: string;
		returnTo: string;
		mode: "verify" | "enroll";
		attempts: number;
		expiresAt: number;
	}
>();
const discovery = new Map<
	string,
	{ as: oauth.AuthorizationServer; at: number }
>();

const limited = (key: string, limit: number) => {
	const entry = failures.get(key);
	if (!entry || entry.resetAt < Date.now()) return false;
	return entry.count >= limit;
};

const fail = (key: string) => {
	const entry = failures.get(key);
	if (!entry || entry.resetAt < Date.now()) {
		failures.set(key, { count: 1, resetAt: Date.now() + WINDOW_MS });
		return;
	}
	entry.count++;
};

const release = (key: string) => {
	const entry = failures.get(key);
	if (entry && entry.resetAt >= Date.now() && entry.count > 0) entry.count--;
};

const reserve = (keys: [string, number][]) => {
	if (keys.some(([key, limit]) => limited(key, limit))) return false;
	for (const [key] of keys) fail(key);
	return true;
};

setInterval(() => {
	const now = Date.now();
	for (const [k, v] of failures) if (v.resetAt < now) failures.delete(k);
	for (const [k, v] of challenges) if (v.expiresAt < now) challenges.delete(k);
	for (const [k, v] of oidcStates) if (v.expiresAt < now) oidcStates.delete(k);
	for (const [k, v] of twoFactorPending)
		if (v.expiresAt < now) twoFactorPending.delete(k);
}, 60_000).unref();

const json = (data: unknown, status = 200, cookies: string[] = []) => {
	const res = new Response(JSON.stringify(data), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
	for (const c of cookies) res.headers.append("set-cookie", c);
	return res;
};

const error = (message: string, status = 400) =>
	json({ error: message }, status);

export const safeReturn = (value: string | null | undefined) => {
	const v = String(value ?? "");
	return v.startsWith("/") &&
		!v.startsWith("//") &&
		(!v.startsWith("/login") || v === "/login/account") &&
		![...v].some(
			(c) => c === "\\" || c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
		)
		? v
		: "/workspace/compass";
};

const startSession = async (
	req: Request,
	server: Server | undefined,
	user: User,
) => {
	const created = await createSession(
		user.id,
		clientIp(req, server),
		req.headers.get("user-agent") ?? "",
	);
	return [
		sessionCookie(req, created.id),
		cookieHeader(
			asCurrent(user, { sessionId: sha256(created.id) }),
			undefined,
			isSecure(req),
		),
	];
};

const requiresTwoFactor = async (providerId: string) =>
	(await kvGet<{ method: string }>("mfa-methods", providerId))?.method ===
	"TWO_FA";

const twoFactorStep = async (
	req: Request,
	user: User,
	providerId: string,
	returnTo: string,
) => {
	const enrolled = (await twoFactorStatus(user.id)).enrolled;
	const required = await requiresTwoFactor(providerId);
	if (!enrolled && !required) return undefined;
	if (enrolled && !required && providerId !== "password") return undefined;
	const id = randomBytes(18).toString("base64url");
	twoFactorPending.set(id, {
		userId: user.id,
		returnTo,
		mode: enrolled ? "verify" : "enroll",
		attempts: 0,
		expiresAt: Date.now() + WINDOW_MS,
	});
	return {
		mode: enrolled ? ("verify" as const) : ("enroll" as const),
		cookie: `${TWO_FACTOR_COOKIE}=${id}; Path=/login; Max-Age=600; HttpOnly; SameSite=Lax${publicOrigin(req).startsWith("https:") ? "; Secure" : ""}`,
		location: `/login/2fa?return=${encodeURIComponent(returnTo)}`,
	};
};

const pendingTwoFactor = (req: Request) => {
	const id = readCookie(req, TWO_FACTOR_COOKIE) ?? "";
	const entry = twoFactorPending.get(id);
	return entry && entry.expiresAt > Date.now() ? { id, entry } : undefined;
};

const clearTwoFactor = (req: Request) =>
	`${TWO_FACTOR_COOKIE}=; Path=/login; Max-Age=0; HttpOnly; SameSite=Lax${publicOrigin(req).startsWith("https:") ? "; Secure" : ""}`;

const signedIn = async (
	req: Request,
	server: Server | undefined,
	user: User,
	providerId: string,
	returnTo: string,
) => {
	const step = await twoFactorStep(req, user, providerId, returnTo);
	if (step)
		return {
			step,
			body: { ok: true, twoFactor: step.mode, returnTo: step.location },
			cookies: [step.cookie],
		};
	return {
		body: { ok: true, returnTo },
		cookies: await startSession(req, server, user),
	};
};

const qr = (uri: string) =>
	`data:image/svg+xml,${encodeURIComponent(renderSVG(uri, { border: 2 }))}`;

const twoFactorMessage = (e: unknown) => {
	if (!(e instanceof TwoFactorError)) throw e;
	if (e.reason === "Blocked")
		return error("too many wrong codes, wait 15 minutes and try again", 429);
	if (e.reason === "InvalidCode") return error("that code is not valid", 401);
	return error("start the setup again", 409);
};

const readBody = async (req: Request) =>
	(await req.json().catch(() => ({}))) as Record<string, unknown>;

const rpFor = (req: Request) => {
	const origin = publicOrigin(req);
	return { origin, rpID: new URL(origin).hostname };
};

const takeChallenge = (req: Request) => {
	const id = readCookie(req, CHALLENGE_COOKIE);
	if (!id) return undefined;
	const entry = challenges.get(id);
	challenges.delete(id);
	return entry && entry.expiresAt > Date.now() ? entry : undefined;
};

const putChallenge = (req: Request, challenge: string, userId?: string) => {
	const id = randomBytes(18).toString("base64url");
	challenges.set(id, {
		challenge,
		userId,
		expiresAt: Date.now() + 5 * 60 * 1000,
	});
	return `${CHALLENGE_COOKIE}=${id}; Path=/login; Max-Age=300; HttpOnly; SameSite=Strict${publicOrigin(req).startsWith("https:") ? "; Secure" : ""}`;
};

const allowHttp = (issuer: string) =>
	process.env.FOSSANTIR_OIDC_ALLOW_HTTP === "1" ||
	/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(issuer);

const httpOptions = (issuer: string) =>
	allowHttp(issuer) ? { [oauth.allowInsecureRequests]: true } : {};

const discover = async (config: OidcConfig) => {
	const cached = discovery.get(config.issuer);
	if (cached && Date.now() - cached.at < 3600_000) return cached.as;
	const issuer = new URL(config.issuer);
	const response = await oauth.discoveryRequest(issuer, {
		algorithm: "oidc",
		...httpOptions(config.issuer),
	});
	const as = await oauth.processDiscoveryResponse(issuer, response);
	discovery.set(config.issuer, { as, at: Date.now() });
	return as;
};

const redirectUri = (req: Request, providerId: string) =>
	`${publicOrigin(req)}/login/oidc/${providerId}/callback`;

const pages = [
	"login",
	"passkey",
	"expired",
	"signed-out",
	"error",
	"2fa",
	"account",
] as const;
type AuthPage = (typeof pages)[number];

const loginPage = (page: AuthPage, message = "", returnTo = "/workspace/compass") =>
	new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Log in to fossantir</title><link rel="icon" href="/login/logo.svg"><style>@font-face{font-family:Source-Sans-Pro;font-weight:400;font-display:swap;src:url(/login/fonts/400.woff2) format("woff2")}@font-face{font-family:Source-Sans-Pro;font-weight:600;font-display:swap;src:url(/login/fonts/600.woff2) format("woff2")}@font-face{font-family:Source-Sans-Pro;font-weight:700;font-display:swap;src:url(/login/fonts/700.woff2) format("woff2")}</style><link rel="stylesheet" href="/login/app.css"><link rel="stylesheet" href="/patches/scrollbars.css"></head><body><div id="root" data-page="${page}" data-message="${Bun.escapeHTML(message)}" data-return="${Bun.escapeHTML(returnTo)}" data-custom-logo="${loginLogo() ? "1" : ""}" data-footer="${Bun.escapeHTML(loginFooter().show ? loginFooter().text : "")}"></div><script src="/login/app.js"></script></body></html>`,
		{
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"content-security-policy":
					"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
				"x-frame-options": "DENY",
			},
		},
	);

const loginFonts: Record<string, string> = {
	"400": "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23",
	"600": "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11",
	"700": "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885",
};

const loginAsset = async (kind: "js" | "css") => {
	try {
		const bundle = await bundleOf("login");
		return new Response(bundle[kind], {
			headers: {
				"content-type":
					kind === "js"
						? "application/javascript; charset=utf-8"
						: "text/css; charset=utf-8",
				"cache-control": "no-store",
			},
		});
	} catch (e) {
		return new Response((e as Error).message, { status: 500 });
	}
};

const REAUTH_ID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const reauthStart = async (req: Request, url: URL) => {
	const id = url.searchParams.get("reauth");
	if (id === null) return undefined;
	if (!REAUTH_ID.test(id))
		throw new AccountError("that checkpoint reauthentication id is invalid");
	const auth = await authenticate(req);
	if (auth.kind !== "session")
		throw new AccountError("sign in before reauthenticating", 401);
	return { id, userId: auth.user.id };
};

const completeOidcReauth = async (
	req: Request,
	providerId: string,
	reauth: { id: string; userId: string },
	claims: Record<string, unknown>,
) => {
	const auth = await authenticate(req);
	if (auth.kind !== "session" || auth.user.id !== reauth.userId)
		throw new AccountError("your session changed during reauthentication", 403);
	const linked = await findOidcIdentity(providerId, String(claims.sub ?? ""));
	if (linked?.id !== reauth.userId)
		throw new AccountError(
			"the identity provider signed in a different account",
			403,
		);
	const [taken] =
		await pg`select user_id from checkpoint_reauthentications where reauthentication_id = ${reauth.id}`;
	if (taken && taken.user_id !== reauth.userId)
		throw new AccountError("that reauthentication belongs to someone else", 403);
	await pg`insert into checkpoint_reauthentications (reauthentication_id, user_id) values (${reauth.id}, ${reauth.userId})
		on conflict (reauthentication_id) do nothing`;
	return `/checkpoints/api/checkpoints/reauthentication/complete/${reauth.id}`;
};

const failure = (message: string) =>
	redirect(`/login/error?message=${encodeURIComponent(message)}`);

const claim = (claims: Record<string, unknown>, name: string) => {
	const value = claims[name];
	return typeof value === "string" ? value : "";
};

const oauth2Claims = async (config: OidcConfig, accessToken: string) => {
	const get = async (url: string) => {
		const response = await fetch(url, {
			headers: {
				authorization: `Bearer ${accessToken}`,
				accept: "application/json",
				"user-agent": "fossantir",
			},
		});
		if (!response.ok)
			throw new AccountError(
				`the provider refused the user info request with ${response.status}`,
			);
		return response.json();
	};
	const info = (await get(config.userinfoEndpoint)) as Record<string, unknown>;
	const claims: Record<string, unknown> = {
		...info,
		sub: String(info[config.subjectClaim] ?? ""),
		email_verified: info[config.emailVerifiedClaim] === true,
	};
	if (config.preset === "github") {
		const emails = (await get("https://api.github.com/user/emails").catch(
			() => [],
		)) as { email: string; primary: boolean; verified: boolean }[];
		const primary = emails.find((e) => e.primary && e.verified);
		if (primary) {
			claims[config.emailClaim] = primary.email;
			claims.email_verified = true;
		}
	}
	return claims;
};

const syncOidcGroups = async (
	user: User,
	config: OidcConfig,
	claims: Record<string, unknown>,
) => {
	const mapping = config.groupMapping ?? {};
	if (!config.groupsClaim || !Object.keys(mapping).length) return user;
	const raw = claims[config.groupsClaim];
	const values = new Set(
		(Array.isArray(raw) ? raw : String(raw ?? "").split(/[\s,]+/))
			.map((v) => String(v))
			.filter(Boolean),
	);
	const wanted = new Set(
		Object.entries(mapping)
			.filter(([value]) => values.has(value))
			.map(([, group]) => group),
	);
	for (const group of new Set(Object.values(mapping))) {
		if (wanted.has(group))
			await addMember(group, user.id).catch(() => {});
		else await removeMember(group, user.id).catch(() => {});
	}
	await refreshPrincipals();
	return (await getUser(user.id)) as User;
};

const oidcUser = async (
	providerId: string,
	config: OidcConfig,
	claims: Record<string, unknown>,
) => {
	const subject = String(claims.sub ?? "");
	if (!subject)
		throw new AccountError("the identity provider did not return a subject");
	const email =
		claims.email_verified === true ? claim(claims, config.emailClaim) : "";
	if (config.allowedEmailDomains.length) {
		const domain = email.split("@")[1]?.toLowerCase() ?? "";
		if (!config.allowedEmailDomains.includes(domain))
			throw new AccountError(
				"your email domain is not allowed to sign in here",
				403,
			);
	}
	const linked = await findOidcIdentity(providerId, subject);
	if (linked) return syncOidcGroups(linked, config, claims);
	const byEmail = email ? await findUserByEmail(email) : undefined;
	if (byEmail) {
		const [other] =
			await pg`select 1 from oidc_identities where provider_id = ${providerId} and user_id = ${byEmail.id}`;
		if (other)
			throw new AccountError(
				"this email belongs to an account linked to a different identity, ask an admin",
				403,
			);
		await linkOidcIdentity(providerId, subject, byEmail.id);
		return syncOidcGroups(byEmail, config, claims);
	}
	if (!config.autoCreateUsers)
		throw new AccountError(
			"no account is linked to this identity, ask an admin to create one",
			403,
		);
	const base = (
		claim(claims, config.usernameClaim) ||
		email.split("@")[0] ||
		`user-${subject.slice(0, 8)}`
	)
		.replace(/[^a-zA-Z0-9._@-]/g, "-")
		.slice(0, 56);
	let username = base;
	for (let n = 2; await findUserByUsername(username); n++)
		username = `${base}-${n}`;
	const created = await createUser({
		username,
		email,
		displayName: claim(claims, config.displayNameClaim) || username,
	});
	for (const group of config.defaultGroups)
		await addMember(group, created.id).catch(() => {});
	await linkOidcIdentity(providerId, subject, created.id);
	return syncOidcGroups((await getUser(created.id)) as User, config, claims);
};

const redirect = (location: string, cookies: string[] = []) => {
	const res = new Response(null, {
		status: 302,
		headers: { location, "cache-control": "no-store" },
	});
	for (const c of cookies) res.headers.append("set-cookie", c);
	return res;
};

export const sameOrigin = (req: Request) => {
	const origin = req.headers.get("origin");
	if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
	return origin === publicOrigin(req) || origin === new URL(req.url).origin;
};

export const isPublicPath = (path: string) =>
	path === "/login" ||
	path.startsWith("/login/") ||
	path === "/logout" ||
	path === "/multipass/api/logout" ||
	path === "/multipass/api/oauth2/token" ||
	path === "/multipass/api/oauth2/revoke_token" ||
	path === "/assets/logo.svg" ||
	path === "/patches/scrollbars.css" ||
	path === "/favicon.ico";

export const handleLogin = async (
	req: Request,
	url: URL,
	path: string,
	server?: Server,
) => {
	const method = req.method.toUpperCase();
	const samlMatch = path.match(/^\/login\/saml\/([a-zA-Z0-9-]+)(\/callback)?$/);
	if (samlMatch && ((method === "GET" && !samlMatch[2]) || (method === "POST" && samlMatch[2]))) {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed) return rateLimitResponse(decision, "rate limit exceeded on SAML login");
		const provider = await getProvider(samlMatch[1]);
		if (provider?.type !== "saml" || !provider.enabled) return failure("that sign-in method is not available");
		try {
			if (!samlMatch[2]) {
				const started = await startSaml(req, provider, safeReturn(url.searchParams.get("return")));
				return redirect(started.target, [started.cookie]);
			}
			const completed = await finishSaml(req, provider);
			await auditLogin(req, "auth.login.saml", "success", clientIp(req, server), completed.user, { provider: provider.id });
			const next = await signedIn(req, server, completed.user, provider.id, completed.returnTo);
			return redirect(next.body.returnTo, next.cookies);
		} catch (reason) {
			await auditLogin(req, "auth.login.saml", "failure", clientIp(req, server), {}, { provider: provider.id, reason: reason instanceof Error ? reason.message : "invalid response" });
			return error("SAML sign-in failed", 401);
		}
	}
	const signsOut = path === "/logout" || path === "/multipass/api/logout";
	if ((method === "POST" || signsOut) && !sameOrigin(req))
		return error("cross-site request refused", 403);

	if (path.startsWith("/login/invite/")) {
		return invitationAcceptance.handle({ req, url, path, method, body: async () => req.headers.get("content-type")?.includes("application/json") ? req.json() : Object.fromEntries(new URLSearchParams(await req.text())) });
	}

	if (path === "/logout" || path === "/multipass/api/logout") {
		const id = readCookie(req, SESSION_COOKIE);
		if (id) {
			const who = await authenticate(req);
			if (who.kind === "session")
				await auditLogin(req, "auth.logout", "success", clientIp(req, server), who.user);
			await deleteSession(id);
		}
		return redirect("/login/signed-out", clearCookies(req));
	}

	if (path === "/login" && method === "GET") {
		const auth = await authenticate(req);
		if (auth.kind === "session" && !url.searchParams.has("setup"))
			return redirect(safeReturn(url.searchParams.get("return")));
		return loginPage(
			"login",
			url.searchParams.get("error") ?? "",
			safeReturn(url.searchParams.get("return")),
		);
	}

	if (method === "GET" && path === "/login/app.js") return loginAsset("js");
	if (method === "GET" && path === "/login/app.css") return loginAsset("css");

	const named = pages.find(
		(name) => name !== "login" && path === `/login/${name}`,
	);
	if (named && method === "GET")
		return loginPage(
			named,
			url.searchParams.get("message") ?? "",
			safeReturn(url.searchParams.get("return")),
		);

	if (path === "/login/methods" && method === "GET") {
		const providers = await listProviders();
		const auth = await authenticate(req);
		return json({
			setup: (await userCount()) === 0,
			signedIn: auth.kind === "session",
			password: providers.some((p) => p.type === "password" && p.enabled),
			passkey: providers.some((p) => p.type === "passkey" && p.enabled),
			saml: providers.filter((p) => p.type === "saml" && p.enabled).map((p) => ({ id: p.id, name: p.displayName })),
			oidc: providers
				.filter((p) => p.type === "oidc" && p.enabled)
				.map((p) => ({ id: p.id, name: p.displayName })),
		});
	}

	if (path === "/login/setup" && method === "POST") {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed)
			return rateLimitResponse(decision, "rate limit exceeded on /login/setup");
		const body = await readBody(req);
		try {
			const user = await pg
				.begin(async (tx) => {
					await tx`select pg_advisory_xact_lock(4242)`;
					const [{ n }] = await tx`select count(*)::int as n from users`;
					if (n > 0) throw new AccountError("setup is already done", 409);
					return true;
				})
				.then(() =>
					createUser({
						id: LEGACY_USER_ID,
						username: String(body.username ?? ""),
						displayName: String(body.displayName ?? ""),
						email: String(body.email ?? ""),
						password: String(body.password ?? ""),
						isAdmin: true,
					}),
				);
			await importLegacyTokens();
			await auditLogin(req, "auth.setup", "success", clientIp(req, server), user);
			return json(
				{ ok: true, returnTo: "/workspace/compass" },
				200,
				await startSession(req, server, user),
			);
		} catch (e) {
			return error((e as Error).message, (e as AccountError).status ?? 400);
		}
	}

	const capFile = path.match(/^\/login\/cap\/([a-z_]+\.wasm)$/)?.[1];
	if (capFile && capWasm[capFile] && method === "GET")
		return new Response(Bun.file(capWasm[capFile]), {
			headers: {
				"content-type": "application/wasm",
				"cache-control": "public, max-age=86400",
			},
		});

	if (
		(path === "/login/cap/challenge" || path === "/login/cap/redeem") &&
		method === "POST"
	) {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed)
			return rateLimitResponse(decision, "rate limit exceeded on the captcha");
		if (path === "/login/cap/challenge")
			return json(
				await cap.createChallenge({ challengeDifficulty: capDifficulty }),
			);
		const body = await readBody(req);
		return json(
			await cap.redeemChallenge({
				token: String(body.token ?? ""),
				solutions: Array.isArray(body.solutions) ? body.solutions : [],
			}),
		);
	}

	if (path === "/login/password" && method === "POST") {
		if (!(await isMethodEnabled("password")))
			return error("password login is disabled", 403);
		const body = await readBody(req);
		const human = capSkipped
			? { success: true }
			: await cap.validateToken(String(body.capToken ?? "")).catch(() => ({ success: false }));
		if (!human.success)
			return error("complete the check that you are human", 400);
		const username = String(body.username ?? "")
			.trim()
			.toLowerCase();
		const ipKey = `ip:${clientIp(req, server)}`;
		const userKey = `user:${username}`;
		if (!reserve([[ipKey, IP_LIMIT], [userKey, USER_LIMIT]])) {
			await auditLogin(req, "auth.login.password", "denied", clientIp(req, server), { username }, { reason: "rate limited" });
			return error(
				"too many failed attempts, wait a few minutes and try again",
				429,
			);
		}
		const user = await verifyPassword(username, String(body.password ?? ""));
		if (user?.status !== "active") {
			await auditLogin(req, "auth.login.password", "failure", clientIp(req, server), { username });
			return error("wrong username or password", 401);
		}
		release(ipKey);
		failures.delete(userKey);
		await auditLogin(req, "auth.login.password", "success", clientIp(req, server), user);
		const next = await signedIn(
			req,
			server,
			user,
			"password",
			safeReturn(String(body.returnTo ?? "")),
		);
		return json(next.body, 200, next.cookies);
	}

	if (path === "/login/passkey/options" && method === "POST") {
		if (!(await isMethodEnabled("passkey")))
			return error("passkey login is disabled", 403);
		const { rpID } = rpFor(req);
		const options = await generateAuthenticationOptions({
			rpID,
			userVerification: "preferred",
		});
		return json(options, 200, [putChallenge(req, options.challenge)]);
	}

	if (path === "/login/passkey/verify" && method === "POST") {
		if (!(await isMethodEnabled("passkey")))
			return error("passkey login is disabled", 403);
		const ipKey = `ip:${clientIp(req, server)}`;
		if (!reserve([[ipKey, IP_LIMIT]]))
			return error(
				"too many failed attempts, wait a few minutes and try again",
				429,
			);
		const body = await readBody(req);
		const pending = takeChallenge(req);
		const response = body.response as { id?: string } | undefined;
		const credential = response?.id ? await getPasskey(response.id) : undefined;
		if (!pending || !credential) {
			await auditLogin(req, "auth.login.passkey", "failure", clientIp(req, server), {}, { reason: "unknown passkey" });
			return error("that passkey is not registered here", 401);
		}
		const { origin, rpID } = rpFor(req);
		const verification = await verifyAuthenticationResponse({
			response: body.response as never,
			expectedChallenge: pending.challenge,
			expectedOrigin: origin,
			expectedRPID: rpID,
			credential: {
				id: credential.id,
				publicKey: credential.publicKey,
				counter: credential.counter,
				transports: credential.transports as never,
			},
			requireUserVerification: false,
		}).catch(() => undefined);
		const user = await getUser(credential.userId);
		if (!verification?.verified || !user || user.status !== "active") {
			await auditLogin(req, "auth.login.passkey", "failure", clientIp(req, server), user ?? {}, { reason: "verification failed" });
			return error("passkey verification failed", 401);
		}
		release(ipKey);
		await touchPasskey(
			credential.id,
			verification.authenticationInfo.newCounter,
		);
		await auditLogin(req, "auth.login.passkey", "success", clientIp(req, server), user);
		const next = await signedIn(req, server, user, "passkey", safeReturn(String(body.returnTo ?? "")));
		return json(next.body, 200, next.cookies);
	}

	if (path === "/login/passkey/register/options" && method === "POST") {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed)
			return rateLimitResponse(
				decision,
				"rate limit exceeded on passkey registration",
			);
		const auth = await authenticate(req);
		if (auth.kind !== "session") return error("sign in first", 401);
		const { rpID } = rpFor(req);
		const existing = await passkeysFor(auth.user.id);
		const options = await generateRegistrationOptions({
			rpName: "fossantir",
			rpID,
			userName: auth.user.username,
			userDisplayName: auth.user.displayName,
			userID: Buffer.from(auth.user.id.replace(/-/g, ""), "hex"),
			attestationType: "none",
			excludeCredentials: existing.map((c) => ({
				id: c.id,
				transports: c.transports as never,
			})),
			authenticatorSelection: {
				residentKey: "required",
				userVerification: "preferred",
			},
		});
		return json(options, 200, [
			putChallenge(req, options.challenge, auth.user.id),
		]);
	}

	if (path === "/login/passkey/register/verify" && method === "POST") {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed)
			return rateLimitResponse(
				decision,
				"rate limit exceeded on passkey registration",
			);
		const auth = await authenticate(req);
		if (auth.kind !== "session") return error("sign in first", 401);
		const pending = takeChallenge(req);
		if (!pending || pending.userId !== auth.user.id)
			return error("the registration expired, try again");
		const body = await readBody(req);
		const { origin, rpID } = rpFor(req);
		const verification = await verifyRegistrationResponse({
			response: body.response as never,
			expectedChallenge: pending.challenge,
			expectedOrigin: origin,
			expectedRPID: rpID,
			requireUserVerification: false,
		}).catch((e: Error) => ({ verified: false, error: e.message }) as const);
		if (
			!verification.verified ||
			!("registrationInfo" in verification) ||
			!verification.registrationInfo
		)
			return error("the passkey could not be verified");
		const { credential } = verification.registrationInfo;
		await savePasskey({
			id: credential.id,
			userId: auth.user.id,
			publicKey: credential.publicKey,
			counter: credential.counter,
			transports: credential.transports ?? [],
			name: String(body.name ?? "").slice(0, 80) || "Passkey",
		});
		await auditLogin(req, "auth.passkey.register", "success", clientIp(req, server), auth.user);
		return json({ ok: true });
	}

	const oidcMatch = path.match(/^\/login\/oidc\/([a-z0-9-]+)(\/callback)?$/);
	if (oidcMatch && method === "GET") {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed)
			return rateLimitResponse(decision, "rate limit exceeded on oidc login");
		const provider = await getProvider(oidcMatch[1]);
		if (provider?.type !== "oidc" || !provider.enabled)
			return failure("that sign-in method is not available");
		const config = provider.config as OidcConfig;
		const secret = await providerSecret(config);
		const client: oauth.Client = { client_id: config.clientId };
		const clientAuth = secret ? oauth.ClientSecretPost(secret) : oauth.None();
		try {
			const oauth2 = config.protocol === "oauth2";
			const as: oauth.AuthorizationServer = oauth2
				? {
						issuer: new URL(config.authorizationEndpoint).origin,
						authorization_endpoint: config.authorizationEndpoint,
						token_endpoint: config.tokenEndpoint,
					}
				: await discover(config);
			if (!oidcMatch[2]) {
				const reauth = await reauthStart(req, url);
				const verifier = oauth.generateRandomCodeVerifier();
				const state = oauth.generateRandomState();
				const nonce = oauth.generateRandomNonce();
				oidcStates.set(state, {
					providerId: provider.id,
					verifier,
					nonce,
					returnTo: safeReturn(url.searchParams.get("return")),
					expiresAt: Date.now() + WINDOW_MS,
					reauth,
				});
				const target = new URL(String(as.authorization_endpoint));
				target.searchParams.set("client_id", config.clientId);
				target.searchParams.set("redirect_uri", redirectUri(req, provider.id));
				target.searchParams.set("response_type", "code");
				target.searchParams.set("scope", config.scopes.join(" "));
				target.searchParams.set(
					"code_challenge",
					await oauth.calculatePKCECodeChallenge(verifier),
				);
				target.searchParams.set("code_challenge_method", "S256");
				target.searchParams.set("state", state);
				if (!oauth2) target.searchParams.set("nonce", nonce);
				if (reauth) {
					target.searchParams.set("prompt", "login");
					target.searchParams.set("max_age", "0");
				}
				return redirect(target.href, [
					`${OIDC_COOKIE}=${state}; Path=/login/oidc; Max-Age=600; HttpOnly; SameSite=Lax${isSecure(req) ? "; Secure" : ""}`,
				]);
			}
			const state = url.searchParams.get("state") ?? "";
			const pending = oidcStates.get(state);
			if (!state || readCookie(req, OIDC_COOKIE) !== state)
				throw new AccountError("the sign-in request expired, try again");
			oidcStates.delete(state);
			if (!pending || pending.providerId !== provider.id)
				throw new AccountError("the sign-in request expired, try again");
			const params = oauth.validateAuthResponse(as, client, url, state);
			const response = await oauth.authorizationCodeGrantRequest(
				as,
				client,
				clientAuth,
				params,
				redirectUri(req, provider.id),
				pending.verifier,
				httpOptions(config.issuer || config.tokenEndpoint),
			);
			if (oauth2) {
				const result = await oauth.processAuthorizationCodeResponse(
					as,
					client,
					response,
					{ requireIdToken: false },
				);
				const claims = await oauth2Claims(config, result.access_token);
				if (pending.reauth) {
					const done = await completeOidcReauth(req, provider.id, pending.reauth, claims);
					await auditLogin(req, "auth.reauth.oidc", "success", clientIp(req, server), { id: pending.reauth.userId }, { provider: provider.id, reauthenticationId: pending.reauth.id });
					return redirect(done);
				}
				const user = await oidcUser(provider.id, config, claims);
				if (user.status !== "active")
					throw new AccountError("this account is disabled", 403);
				void syncPictureClaim(user.id, claims.picture ?? claims.avatar_url);
				await auditLogin(req, "auth.login.oidc", "success", clientIp(req, server), user, { provider: provider.id });
				const next = await signedIn(req, server, user, provider.id, pending.returnTo);
				return redirect(next.body.returnTo, next.cookies);
			}
			const result = await oauth.processAuthorizationCodeResponse(
				as,
				client,
				response,
				{
					expectedNonce: pending.nonce,
					requireIdToken: true,
					...(pending.reauth ? { maxAge: 0 } : {}),
				},
			);
			const claims = {
				...(oauth.getValidatedIdTokenClaims(result) ?? {}),
			} as Record<string, unknown>;
			if (as.userinfo_endpoint && result.access_token) {
				const info = await oauth.userInfoRequest(
					as,
					client,
					result.access_token,
					httpOptions(config.issuer),
				);
				const extra = await oauth
					.processUserInfoResponse(as, client, String(claims.sub), info)
					.catch(() => ({}));
				Object.assign(claims, extra, { sub: claims.sub });
			}
			if (pending.reauth) {
				const done = await completeOidcReauth(
					req,
					provider.id,
					pending.reauth,
					claims,
				);
				await auditLogin(req, "auth.reauth.oidc", "success", clientIp(req, server), { id: pending.reauth.userId }, { provider: provider.id, reauthenticationId: pending.reauth.id });
				return redirect(done);
			}
			const user = await oidcUser(provider.id, config, claims);
			if (user.status !== "active")
				throw new AccountError("this account is disabled", 403);
			void syncPictureClaim(user.id, claims.picture);
			await auditLogin(req, "auth.login.oidc", "success", clientIp(req, server), user, { provider: provider.id });
			const next = await signedIn(req, server, user, provider.id, pending.returnTo);
			return redirect(next.body.returnTo, next.cookies);
		} catch (e) {
			console.error(`[auth] oidc ${provider.id}: ${(e as Error).message}`);
			await auditLogin(req, "auth.login.oidc", "failure", clientIp(req, server), {}, { provider: provider.id, reason: (e as Error).message });
			const message =
				e instanceof AccountError
					? e.message
					: "sign-in with that provider failed";
			return failure(message);
		}
	}

	if (path.startsWith("/login/2fa/")) {
		const decision = consumeRateLimit("auth", `ip:${clientIp(req, server)}`);
		if (!decision.allowed)
			return rateLimitResponse(decision, "rate limit exceeded on two-factor");
		const pending = pendingTwoFactor(req);
		if (!pending)
			return error("the sign-in expired, log in again", 401);
		const { id, entry } = pending;
		const user = await getUser(entry.userId);
		if (user?.status !== "active") {
			twoFactorPending.delete(id);
			return error("this account is disabled", 403);
		}
		const finish = async (extra: Record<string, unknown> = {}) => {
			twoFactorPending.delete(id);
			await auditLogin(req, "auth.login.2fa", "success", clientIp(req, server), user);
			return json({ ok: true, returnTo: entry.returnTo, ...extra }, 200, [
				...(await startSession(req, server, user)),
				clearTwoFactor(req),
			]);
		};
		if (path === "/login/2fa/state" && method === "GET")
			return json({ mode: entry.mode, username: user.username });
		const body = method === "POST" ? await readBody(req) : {};
		const code = String(body.code ?? "").trim();
		if (path === "/login/2fa/verify" && method === "POST" && entry.mode === "verify") {
			const outcome = await checkTwoFactor(user.id, code);
			if (outcome === "valid") return finish();
			if (outcome === "blocked")
				return error("too many wrong codes, wait 15 minutes and try again", 429);
			entry.attempts++;
			if (entry.attempts >= 5) twoFactorPending.delete(id);
			await auditLogin(req, "auth.login.2fa", "failure", clientIp(req, server), user);
			return error(
				entry.attempts >= 5 ? "too many wrong codes, log in again" : "that code is not valid",
				401,
			);
		}
		if (path === "/login/2fa/enroll/start" && method === "POST" && entry.mode === "enroll") {
			try {
				const started = await beginTwoFactor(user.id, user.username);
				return json({ secret: started.secret, qr: qr(started.otpauthUri) });
			} catch (e) {
				return twoFactorMessage(e);
			}
		}
		if (path === "/login/2fa/enroll/confirm" && method === "POST" && entry.mode === "enroll") {
			try {
				return finish({ recoveryCodes: await finishTwoFactor(user.id, code) });
			} catch (e) {
				return twoFactorMessage(e);
			}
		}
		return error("not found", 404);
	}

	if (path.startsWith("/login/account/")) {
		if (method === "DELETE" && !sameOrigin(req))
			return error("cross-site request refused", 403);
		const auth = await authenticate(req);
		if (auth.kind !== "session") return error("sign in first", 401);
		const me = auth.user;
		const body = method === "POST" ? await readBody(req) : {};
		const code = String(body.code ?? "").trim();
		if (path === "/login/account/state" && method === "GET") {
			const [providers, sessions, passkeys, twoFactor, [passwordRow]] = await Promise.all([
				listProviders(),
				listSessions(me.id),
				passkeysFor(me.id),
				twoFactorStatus(me.id),
				pg`select 1 from password_credentials where user_id = ${me.id}`,
			]);
			return json({
				user: { username: me.username, displayName: me.displayName, email: me.email, avatar: avatarUrl(me.id) },
				twoFactor: { ...twoFactor, required: await requiresTwoFactor("password") },
				passwordEnabled: providers.some((p) => p.type === "password" && p.enabled),
				hasPassword: Boolean(passwordRow),
				passkeyEnabled: providers.some((p) => p.type === "passkey" && p.enabled),
				passkeys,
				sessions: sessions.map((s) => ({
					id: s.id,
					createdAt: s.createdAt,
					lastSeenAt: s.lastSeenAt,
					ip: s.ip,
					userAgent: s.userAgent,
					current: Boolean(me.sessionId?.startsWith(String(s.id))),
				})),
			});
		}
		try {
			if (path === "/login/account/2fa/start" && method === "POST") {
				const started = await beginTwoFactor(me.id, me.username);
				return json({ secret: started.secret, qr: qr(started.otpauthUri) });
			}
			if (path === "/login/account/2fa/confirm" && method === "POST") {
				const recoveryCodes = await finishTwoFactor(me.id, code);
				await auditLogin(req, "auth.2fa.enroll", "success", clientIp(req, server), me);
				return json({ recoveryCodes });
			}
			if (path === "/login/account/2fa/recovery" && method === "POST")
				return json({ recoveryCodes: await newTwoFactorRecovery(me.id, code) });
			if (path === "/login/account/2fa/disable" && method === "POST") {
				if (await requiresTwoFactor("password"))
					return error("your organization requires two-factor authentication", 403);
				const outcome = await checkTwoFactor(me.id, code);
				if (outcome === "blocked")
					return error("too many wrong codes, wait 15 minutes and try again", 429);
				if (outcome !== "valid") return error("that code is not valid", 401);
				await resetTwoFactor(me.id);
				await auditLogin(req, "auth.2fa.disable", "success", clientIp(req, server), me);
				return json({ ok: true });
			}
		} catch (e) {
			return twoFactorMessage(e);
		}
		if (path === "/login/account/password" && method === "POST") {
			const current = String(body.current ?? "");
			const next = String(body.next ?? "");
			const [row] = await pg`select 1 from password_credentials where user_id = ${me.id}`;
			const changeKey = `pwchange:${me.id}`;
			if (row && limited(changeKey, USER_LIMIT))
				return error(
					"too many failed attempts, wait a few minutes and try again",
					429,
				);
			if (row && !(await verifyPassword(me.username, current))) {
				fail(changeKey);
				return error("your current password is wrong", 401);
			}
			failures.delete(changeKey);
			try {
				checkPassword(next);
			} catch (e) {
				return error((e as Error).message);
			}
			await setPassword(me.id, next);
			await deleteOtherUserSessions(me.id, me.sessionId ?? "");
			await auditLogin(req, "auth.password.change", "success", clientIp(req, server), me);
			return json({ ok: true });
		}
		const passkey = path.match(/^\/login\/account\/passkeys\/([^/]+)$/);
		if (passkey && method === "DELETE") {
			await deletePasskey(me.id, decodeURIComponent(passkey[1]));
			return json({ ok: true });
		}
		const session = path.match(/^\/login\/account\/sessions\/([a-f0-9]{12})$/);
		if (session && method === "DELETE") {
			if (me.sessionId?.startsWith(session[1]))
				return error("use log out to end this session", 409);
			await deleteUserSessionByPrefix(me.id, session[1]);
			return json({ ok: true });
		}
		return error("not found", 404);
	}

	const font = path.match(/^\/login\/fonts\/(\d{3})\.woff2$/)?.[1];
	if (font && loginFonts[font])
		return new Response(
			Bun.file(
				join(
					import.meta.dir,
					"..",
					"..",
					"bundles",
					"frontend",
					`${loginFonts[font]}.woff2`,
				),
			),
			{
				headers: {
					"content-type": "font/woff2",
					"cache-control": "public, max-age=31536000, immutable",
				},
			},
		);

	if (path === "/login/logo.svg" || path === "/login/logo") {
		const custom = loginLogo();
		if (custom)
			return new Response(custom.bytes, {
				headers: {
					"content-type": custom.type,
					"cache-control": "no-cache",
					"x-content-type-options": "nosniff",
					"content-security-policy":
						"default-src 'none'; style-src 'unsafe-inline'; sandbox",
				},
			});
		return new Response(
			Bun.file(join(import.meta.dir, "..", "..", "assets", "logo.svg")),
			{ headers: { "content-type": "image/svg+xml" } },
		);
	}

	return undefined;
};
