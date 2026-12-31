import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { base32Decode, totpAt } from "../lib/totp";
import { cookiesOf, login, startServer } from "./auth-server";
import { capToken } from "../../scripts/cap-token.cjs";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = "";

const grants = new Map<string, string>();
const provider = Bun.serve({
	port: 0,
	fetch: async (req) => {
		const url = new URL(req.url);
		if (url.pathname === "/authorize") {
			const code = randomBytes(8).toString("hex");
			grants.set(code, String(url.searchParams.get("code_challenge")));
			const back = new URL(String(url.searchParams.get("redirect_uri")));
			back.searchParams.set("code", code);
			back.searchParams.set("state", String(url.searchParams.get("state")));
			return Response.redirect(back.href, 302);
		}
		if (url.pathname === "/token") {
			const form = new URLSearchParams(await req.text());
			const challenge = new Bun.CryptoHasher("sha256")
				.update(String(form.get("code_verifier")))
				.digest("base64url");
			if (
				grants.get(String(form.get("code"))) !== challenge ||
				form.get("client_secret") !== "pasted-secret"
			)
				return Response.json({ error: "invalid_grant" }, { status: 400 });
			return Response.json({ access_token: "oauth-access", token_type: "Bearer" });
		}
		if (url.pathname === "/users/@me") {
			if (req.headers.get("authorization") !== "Bearer oauth-access")
				return new Response("unauthorized", { status: 401 });
			return Response.json({
				id: "80351110224678912",
				username: "nelly",
				global_name: "Nelly",
				email: "nelly@example.com",
				verified: true,
			});
		}
		return new Response("not found", { status: 404 });
	},
});

beforeAll(async () => {
	server = await startServer("fossantir_test_auth_2fa");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", password: "root password 1" }),
	});
	admin = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
}, 180_000);

afterAll(async () => {
	await server.stop();
	provider.stop(true);
});

const jarOf = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");

const call = (
	path: string,
	cookie: string,
	body?: unknown,
	method = body === undefined ? "GET" : "POST",
) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", origin, cookie },
		body: body === undefined ? undefined : JSON.stringify(body),
		redirect: "manual",
	});

const createUser = (username: string) =>
	call("/fossantir/api/admin/users", admin, {
		username,
		password: `${username} password 1`,
	}).then((r) => r.json());

const passwordLogin = async (username: string) =>
	fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			capToken: await capToken(origin),
			username,
			password: `${username} password 1`,
			returnTo: "/workspace/notepad",
		}),
	});

const enroll = async (start: string, confirm: string, cookie: string) => {
	const setup = await call(start, cookie, {}).then((r) => r.json());
	expect(setup.qr).toStartWith("data:image/svg+xml,");
	const secret = base32Decode(setup.secret);
	const confirmed = await call(confirm, cookie, {
		code: totpAt(secret, Date.now()),
	});
	expect(confirmed.status).toBe(200);
	return { secret, confirmed };
};

test("a password login with two-factor on needs a code before it gets a session", async () => {
	const user = await createUser("dana");
	const first = await login(origin, "dana", "dana password 1");
	const { secret, confirmed } = await enroll(
		"/login/account/2fa/start",
		"/login/account/2fa/confirm",
		first.cookie,
	);
	const { recoveryCodes } = await confirmed.json();
	expect(recoveryCodes).toHaveLength(10);

	const attempt = await passwordLogin("dana");
	expect(attempt.status).toBe(200);
	expect(await attempt.json()).toMatchObject({
		twoFactor: "verify",
		returnTo: "/login/2fa?return=%2Fworkspace%2Fnotepad",
	});
	const pending = cookiesOf(attempt);
	expect(pending.FOSSANTIR_SESSION).toBeUndefined();
	const challenge = `FOSSANTIR_2FA=${pending.FOSSANTIR_2FA}`;
	expect(
		await call("/login/2fa/state", challenge).then((r) => r.json()),
	).toEqual({ mode: "verify", username: "dana" });

	const wrong = await call("/login/2fa/verify", challenge, { code: "000000" });
	expect(wrong.status).toBe(401);
	expect(cookiesOf(wrong).FOSSANTIR_SESSION).toBeUndefined();

	const passed = await call("/login/2fa/verify", challenge, {
		code: totpAt(secret, Date.now() + 30_000),
	});
	expect(passed.status).toBe(200);
	expect((await passed.json()).returnTo).toBe("/workspace/notepad");
	const session = `FOSSANTIR_SESSION=${cookiesOf(passed).FOSSANTIR_SESSION}`;
	const me = await call("/multipass/api/me", session).then((r) => r.json());
	expect(me.id).toBe(user.id);
	expect((await call("/login/2fa/state", challenge)).status).toBe(401);

	const again = cookiesOf(await passwordLogin("dana")).FOSSANTIR_2FA;
	const recovered = await call("/login/2fa/verify", `FOSSANTIR_2FA=${again}`, {
		code: recoveryCodes[0],
	});
	expect(recovered.status).toBe(200);
	const state = await call(
		"/login/account/state",
		`FOSSANTIR_SESSION=${cookiesOf(recovered).FOSSANTIR_SESSION}`,
	).then((r) => r.json());
	expect(state.twoFactor).toMatchObject({
		enrolled: true,
		recoveryCodesRemaining: 9,
	});
	const reused = cookiesOf(await passwordLogin("dana")).FOSSANTIR_2FA;
	expect(
		(
			await call("/login/2fa/verify", `FOSSANTIR_2FA=${reused}`, {
				code: recoveryCodes[0],
			})
		).status,
	).toBe(401);

	const users = await call("/fossantir/api/admin/users", admin).then((r) =>
		r.json(),
	);
	expect(users.find((u: { id: string }) => u.id === user.id).twoFactor).toBe(
		true,
	);
	expect(
		(await call(`/fossantir/api/admin/users/${user.id}/2fa`, admin, undefined, "DELETE"))
			.status,
	).toBe(200);
	const after = await passwordLogin("dana");
	expect(cookiesOf(after).FOSSANTIR_SESSION).toBeTruthy();
});

test("requiring two-factor for passwords makes new users enroll before they get in", async () => {
	await createUser("erin");
	const required = await call(
		"/fossantir/api/admin/providers/password",
		admin,
		{ requireTwoFactor: true },
		"PUT",
	).then((r) => r.json());
	expect(required.requireTwoFactor).toBe(true);
	try {
		const attempt = await passwordLogin("erin");
		expect(await attempt.json()).toMatchObject({ twoFactor: "enroll" });
		const challenge = `FOSSANTIR_2FA=${cookiesOf(attempt).FOSSANTIR_2FA}`;
		expect((await call("/login/2fa/verify", challenge, { code: "123456" })).status).toBe(404);
		const { confirmed } = await enroll(
			"/login/2fa/enroll/start",
			"/login/2fa/enroll/confirm",
			challenge,
		);
		const body = await confirmed.json();
		expect(body.recoveryCodes).toHaveLength(10);
		const session = `FOSSANTIR_SESSION=${cookiesOf(confirmed).FOSSANTIR_SESSION}`;
		expect((await call("/multipass/api/me", session).then((r) => r.json())).username).toBe("erin");
		const state = await call("/login/account/state", session).then((r) => r.json());
		expect(state.twoFactor).toMatchObject({ enrolled: true, required: true });
		const disable = await call("/login/account/2fa/disable", session, {
			code: body.recoveryCodes[0],
		});
		expect(disable.status).toBe(403);
	} finally {
		await call(
			"/fossantir/api/admin/providers/password",
			admin,
			{ requireTwoFactor: false },
			"PUT",
		);
	}
});

test("sign in through a plain oauth2 provider with a pasted, encrypted client secret", async () => {
	const base = `http://localhost:${provider.port}`;
	const created = await call("/fossantir/api/admin/providers", admin, {
		displayName: "Discord",
		config: {
			protocol: "oauth2",
			preset: "discord",
			authorizationEndpoint: `${base}/authorize`,
			tokenEndpoint: `${base}/token`,
			userinfoEndpoint: `${base}/users/@me`,
			clientId: "discord-client",
			clientSecret: "pasted-secret",
			scopes: ["identify", "email"],
			subjectClaim: "id",
			usernameClaim: "username",
			displayNameClaim: "global_name",
			emailVerifiedClaim: "verified",
		},
	}).then((r) => r.json());
	expect(created.config.hasClientSecret).toBe(true);
	expect(JSON.stringify(created)).not.toContain("pasted-secret");
	expect(created.config.clientSecretSealed).toBeUndefined();
	const listed = await call("/fossantir/api/admin/providers", admin).then((r) => r.text());
	expect(listed).not.toContain("pasted-secret");
	expect(listed).not.toContain("clientSecretSealed");

	const start = await fetch(`${origin}/login/oidc/${created.id}?return=%2Fworkspace%2Fnotepad`, {
		redirect: "manual",
	});
	const authorize = new URL(String(start.headers.get("location")));
	expect(authorize.origin).toBe(base);
	expect(authorize.searchParams.get("nonce")).toBeNull();
	expect(authorize.searchParams.get("scope")).toBe("identify email");
	const back = await fetch(authorize, { redirect: "manual" });
	const callback = await fetch(String(back.headers.get("location")), {
		redirect: "manual",
		headers: { cookie: jarOf(start) },
	});
	expect(callback.headers.get("location")).toBe("/workspace/notepad");
	const session = `FOSSANTIR_SESSION=${cookiesOf(callback).FOSSANTIR_SESSION}`;
	const me = await call("/multipass/api/me", session).then((r) => r.json());
	expect(me.username).toBe("nelly");
	expect(me.displayName).toBe("Nelly");

	await call(
		`/fossantir/api/admin/providers/${created.id}`,
		admin,
		{ requireTwoFactor: true },
		"PUT",
	);
	const start2 = await fetch(`${origin}/login/oidc/${created.id}`, { redirect: "manual" });
	const back2 = await fetch(String(start2.headers.get("location")), { redirect: "manual" });
	const callback2 = await fetch(String(back2.headers.get("location")), { redirect: "manual", headers: { cookie: jarOf(start2) } });
	expect(callback2.headers.get("location")).toBe("/login/2fa?return=%2Fworkspace%2Fcompass");
	expect(cookiesOf(callback2).FOSSANTIR_SESSION).toBeUndefined();
	expect(cookiesOf(callback2).FOSSANTIR_2FA).toBeTruthy();
});

test("users manage their own password and sessions", async () => {
	await createUser("finn");
	const one = await login(origin, "finn", "finn password 1");
	const two = await login(origin, "finn", "finn password 1");
	const state = await call("/login/account/state", one.cookie).then((r) => r.json());
	expect(state.sessions).toHaveLength(2);
	const other = state.sessions.find((s: { current: boolean }) => !s.current);
	expect(
		(await call(`/login/account/sessions/${other.id}`, one.cookie, undefined, "DELETE")).status,
	).toBe(200);
	await Bun.sleep(16_000);
	expect((await call("/multipass/api/me", two.cookie)).status).toBe(401);

	const wrong = await call("/login/account/password", one.cookie, {
		current: "nope nope nope",
		next: "finn password 2",
	});
	expect(wrong.status).toBe(401);
	const changed = await call("/login/account/password", one.cookie, {
		current: "finn password 1",
		next: "finn password 2",
	});
	expect(changed.status).toBe(200);
	expect((await login(origin, "finn", "finn password 2")).response.status).toBe(200);
	expect((await call("/login/account/state", "")).status).toBe(401);
}, 40_000);
