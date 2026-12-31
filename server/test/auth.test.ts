import { afterAll, beforeAll, expect, test } from "bun:test";
import { createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { capToken } from "../../scripts/cap-token.cjs";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "", jwt: "" };

const b64url = (value: string | Buffer) =>
	Buffer.from(value).toString("base64url");
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
	modulusLength: 2048,
});
const codes = new Map<string, { nonce: string; challenge: string }>();
let identity: Record<string, unknown> = {};

const issuer = Bun.serve({
	port: 0,
	fetch: async (req) => {
		const url = new URL(req.url);
		const base = `http://localhost:${issuer.port}`;
		if (url.pathname === "/.well-known/openid-configuration")
			return Response.json({
				issuer: base,
				authorization_endpoint: `${base}/authorize`,
				token_endpoint: `${base}/token`,
				jwks_uri: `${base}/jwks`,
				response_types_supported: ["code"],
				subject_types_supported: ["public"],
				id_token_signing_alg_values_supported: ["RS256"],
			});
		if (url.pathname === "/jwks")
			return Response.json({
				keys: [
					{
						...publicKey.export({ format: "jwk" }),
						kid: "k1",
						alg: "RS256",
						use: "sig",
					},
				],
			});
		if (url.pathname === "/authorize") {
			const code = randomBytes(12).toString("hex");
			codes.set(code, {
				nonce: url.searchParams.get("nonce") ?? "",
				challenge: url.searchParams.get("code_challenge") ?? "",
			});
			const back = new URL(String(url.searchParams.get("redirect_uri")));
			back.searchParams.set("code", code);
			back.searchParams.set("state", String(url.searchParams.get("state")));
			back.searchParams.set("iss", base);
			return Response.redirect(back.href, 302);
		}
		if (url.pathname === "/token") {
			const form = new URLSearchParams(await req.text());
			const pending = codes.get(String(form.get("code")));
			const verifier = String(form.get("code_verifier"));
			const challenge = new Bun.CryptoHasher("sha256")
				.update(verifier)
				.digest("base64url");
			if (
				!pending ||
				challenge !== pending.challenge ||
				form.get("client_secret") !== "mock-secret"
			)
				return Response.json({ error: "invalid_grant" }, { status: 400 });
			const now = Math.floor(Date.now() / 1000);
			const header = b64url(
				JSON.stringify({ alg: "RS256", typ: "JWT", kid: "k1" }),
			);
			const payload = b64url(
				JSON.stringify({
					iss: base,
					aud: "fossantir-test",
					iat: now,
					auth_time: now,
					exp: now + 300,
					nonce: pending.nonce,
					...identity,
				}),
			);
			const signature = createSign("RSA-SHA256")
				.update(`${header}.${payload}`)
				.sign(privateKey)
				.toString("base64url");
			return Response.json({
				access_token: "mock-access",
				token_type: "Bearer",
				expires_in: 300,
				id_token: `${header}.${payload}.${signature}`,
			});
		}
		return new Response("not found", { status: 404 });
	},
});

beforeAll(async () => {
	server = await startServer("fossantir_test_auth", {
		FOSSANTIR_LOGIN_USER_LIMIT: "3",
		MOCK_OIDC_SECRET: "mock-secret",
	});
	origin = server.origin;
}, 180_000);

afterAll(async () => {
	await server.stop();
	issuer.stop(true);
});

const jarOf = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");

const post = (
	path: string,
	body: unknown,
	headers: Record<string, string> = {},
) =>
	fetch(`${origin}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, ...headers },
		body: JSON.stringify(body),
		redirect: "manual",
	});

test("gate shells, apis and websockets before setup", async () => {
	const shell = await fetch(`${origin}/workspace/compass`, {
		redirect: "manual",
		headers: { accept: "text/html" },
	});
	expect(shell.status).toBe(302);
	expect(shell.headers.get("location")).toBe(
		"/login?return=%2Fworkspace%2Fcompass",
	);
	for (const path of [
		"/compass/api/folders/home/v2",
		"/multipass/api/me",
		"/control-panel/api/enrollments/rids",
		"/assets/content-addressable-storage/frontend/x.js",
		"/comments/ws/subscriptions",
	]) {
		const response = await fetch(`${origin}${path}`);
		expect(response.status).toBe(401);
	}
	const page = await fetch(`${origin}/login`);
	expect(page.status).toBe(200);
	expect(await page.text()).toContain('id="root"');
	expect(
		await fetch(`${origin}/login/methods`).then((r) => r.json()),
	).toMatchObject({ setup: true, password: true, passkey: true, oidc: [] });
});

test("create the first admin through setup, and only once", async () => {
	const short = await post("/login/setup", {
		username: "root",
		password: "short",
	});
	expect(short.status).toBe(400);
	const created = await post("/login/setup", {
		username: "root",
		displayName: "Root Admin",
		password: "root password 1",
	});
	expect(created.status).toBe(200);
	const cookies = cookiesOf(created);
	expect(cookies.FOSSANTIR_SESSION).toBeTruthy();
	expect(
		created.headers
			.getSetCookie()
			.find((c) => c.startsWith("FOSSANTIR_SESSION")),
	).toContain("HttpOnly");
	const me = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: `FOSSANTIR_SESSION=${cookies.FOSSANTIR_SESSION}` },
	}).then((r) => r.json());
	expect(me.username).toBe("root");
	const again = await post("/login/setup", {
		username: "intruder",
		password: "intruder password",
	});
	expect(again.status).toBe(409);
	expect(
		await fetch(`${origin}/login/methods`).then((r) => r.json()),
	).toMatchObject({ setup: false });
});

test("sign in with a password and get the real user everywhere", async () => {
	admin = await login(origin, "root", "root password 1");
	expect(admin.response.status).toBe(200);
	const shell = await fetch(`${origin}/workspace/compass`, {
		headers: { cookie: admin.cookie },
	});
	expect(shell.status).toBe(200);
	const html = await shell.text();
	expect(html).toContain("/patches/admin-link.js");
	const [, payload] = admin.jwt.split(".");
	const claims = JSON.parse(Buffer.from(payload, "base64").toString());
	const me = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: admin.cookie },
	}).then((r) => r.json());
	expect(Buffer.from(claims.sub, "base64").toString("hex")).toBe(
		me.id.replace(/-/g, ""),
	);
	expect(me.displayName).toBe("Root Admin");
});

test("reject wrong passwords and rate limit per username", async () => {
	for (let i = 0; i < 3; i++) {
		const wrong = await post("/login/password", {
			capToken: await capToken(origin),
			username: "root",
			password: "nope nope nope",
		});
		expect(wrong.status).toBe(401);
		expect(cookiesOf(wrong).FOSSANTIR_SESSION).toBeUndefined();
	}
	const limited = await post("/login/password", {
		capToken: await capToken(origin),
		username: "root",
		password: "root password 1",
	});
	expect(limited.status).toBe(429);
	const unknown = await post("/login/password", {
		capToken: await capToken(origin),
		username: "ghost",
		password: "whatever words",
	});
	expect(unknown.status).toBe(401);
	const crossSite = await post(
		"/login/password",
		{ capToken: await capToken(origin), username: "ghost", password: "x" },
		{ origin: "https://evil.example" },
	);
	expect(crossSite.status).toBe(403);
});

test("log out ends the session", async () => {
	const session = await login(origin, "ghost-free", "nothing");
	expect(session.response.status).toBe(401);
	const extra = await post(
		"/fossantir/api/admin/users",
		{ username: "temp", password: "temp password 1" },
		{ cookie: admin.cookie },
	);
	expect(extra.status).toBe(200);
	const temp = await login(origin, "temp", "temp password 1");
	const out = await fetch(`${origin}/multipass/api/logout`, {
		headers: { cookie: temp.cookie },
		redirect: "manual",
	});
	expect(out.status).toBe(302);
	expect(out.headers.get("location")).toBe("/login/signed-out");
	const after = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: temp.cookie },
	});
	expect(after.status).toBe(401);
});

test("non-admins get 403 on admin apps and apis", async () => {
	const created = await post(
		"/fossantir/api/admin/users",
		{ username: "bob", password: "bob password 1" },
		{ cookie: admin.cookie },
	);
	expect(created.status).toBe(200);
	const bob = await login(origin, "bob", "bob password 1");
	expect(bob.response.status).toBe(200);
	for (const path of [
		"/control-panel/api/enrollments/rids",
		"/fossantir/api/admin/users",
		"/workspace/control-panel",
		"/workspace/resource-management",
		"/fossantir/admin",
		"/fossantir/admin/api/overview",
		"/fossantir/admin/auth",
		"/fossantir/api/connectors",
		"/fossantir/metrics",
		"/fossantir/api/metrics",
		"/fossantir/api/health-detail",
		"/fossantir/api/audit-log",
		"/fossantir/api/query-log",
		"/fossantir/api/seed/status",
	]) {
		const response = await fetch(`${origin}${path}`, {
			headers: { cookie: bob.cookie },
		});
		expect(response.status).toBe(403);
	}
	const logoUpdate = await fetch(`${origin}/fossantir/api/settings`, {
		method: "PUT",
		headers: { "content-type": "application/json", cookie: bob.cookie },
		body: JSON.stringify({ logo: "cat" }),
	});
	expect(logoUpdate.status).toBe(403);
	const shell = await fetch(`${origin}/workspace/compass`, {
		headers: { cookie: bob.cookie },
	}).then((r) => r.text());
	expect(shell).not.toContain("admin-link.js");
	expect(shell).toContain("non-admin.js");
	const ok = await fetch(`${origin}/control-panel/api/enrollments/rids`, {
		headers: { cookie: admin.cookie },
	});
	expect(ok.status).toBe(200);
	const adminDashboard = await fetch(`${origin}/fossantir/admin/api/overview`, {
		headers: { cookie: admin.cookie },
	});
	expect(adminDashboard.status).toBe(200);
});

test("tokens belong to their owner and admins see all of them", async () => {
	const bob = await login(origin, "bob", "bob password 1");
	const token = await post(
		"/multipass/api/tokens",
		{ name: "bob agent" },
		{ cookie: bob.cookie },
	).then((r) => r.json());
	const whoami = await fetch(`${origin}/multipass/api/whoami`, {
		headers: { authorization: `Bearer ${token.access_token}` },
	}).then((r) => r.json());
	expect(whoami.username).toBe("bob");
	const own = await fetch(`${origin}/multipass/api/tokens`, {
		headers: { cookie: admin.cookie },
	}).then((r) => r.json());
	expect(
		own.values.some((t: { tokenId: string }) => t.tokenId === token.tokenId),
	).toBe(false);
	const all = await fetch(`${origin}/multipass/api/tokens?all=true`, {
		headers: { cookie: admin.cookie },
	}).then((r) => r.json());
	expect(
		all.values.some((t: { tokenId: string }) => t.tokenId === token.tokenId),
	).toBe(true);
	const revoke = await post(
		"/multipass/api/tokens/revoke",
		{ tokenId: token.tokenId },
		{ cookie: admin.cookie },
	).then((r) => r.json());
	expect(revoke).toBe(true);
	const after = await fetch(`${origin}/multipass/api/whoami`, {
		headers: { authorization: `Bearer ${token.access_token}` },
	});
	expect(after.status).toBe(401);
});

test("disabling a user ends their sessions", async () => {
	const users = await fetch(`${origin}/fossantir/api/admin/users`, {
		headers: { cookie: admin.cookie },
	}).then((r) => r.json());
	const bob = users.find((u: { username: string }) => u.username === "bob");
	const session = await login(origin, "bob", "bob password 1");
	const res = await fetch(`${origin}/fossantir/api/admin/users/${bob.id}`, {
		method: "PUT",
		headers: { "content-type": "application/json", cookie: admin.cookie },
		body: JSON.stringify({ status: "disabled" }),
	});
	expect(res.status).toBe(200);
	expect(
		(
			await fetch(`${origin}/multipass/api/me`, {
				headers: { cookie: session.cookie },
			})
		).status,
	).toBe(401);
	expect((await login(origin, "bob", "bob password 1")).response.status).toBe(
		401,
	);
});

test("sign in through an oidc provider with pkce against a mock issuer", async () => {
	const rejected = await post(
		"/fossantir/api/admin/providers",
		{
			displayName: "Bad",
			config: { issuer: "ftp://nowhere", clientId: "x" },
		},
		{ cookie: admin.cookie },
	);
	expect(rejected.status).toBe(400);
	const pasted = await post(
		"/fossantir/api/admin/providers",
		{
			displayName: "Pasted",
			enabled: false,
			config: {
				issuer: `http://localhost:${issuer.port}`,
				clientId: "x",
				clientSecretRef: "hunter2",
			},
		},
		{ cookie: admin.cookie },
	);
	expect(pasted.status).toBe(200);
	const pastedBody = await pasted.text();
	expect(pastedBody).not.toContain("hunter2");
	expect(JSON.parse(pastedBody).config.hasClientSecret).toBe(true);
	await fetch(`${origin}/fossantir/api/admin/providers/${JSON.parse(pastedBody).id}`, {
		method: "DELETE",
		headers: { cookie: admin.cookie, origin },
	});
	const provider = await post(
		"/fossantir/api/admin/providers",
		{
			displayName: "Mock IdP",
			config: {
				issuer: `http://localhost:${issuer.port}`,
				clientId: "fossantir-test",
				clientSecretRef: "env:MOCK_OIDC_SECRET",
				allowedEmailDomains: ["example.com"],
				defaultGroups: [],
			},
		},
		{ cookie: admin.cookie },
	).then((r) => r.json());
	expect(provider.id).toStartWith("oidc-");
	const methods = await fetch(`${origin}/login/methods`).then((r) => r.json());
	expect(methods.oidc).toEqual([{ id: provider.id, name: "Mock IdP" }]);

	const run = async () => {
		const start = await fetch(
			`${origin}/login/oidc/${provider.id}?return=%2Fworkspace%2Fnotepad`,
			{ redirect: "manual" },
		);
		expect(start.status).toBe(302);
		const authorize = new URL(String(start.headers.get("location")));
		expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
		const back = await fetch(authorize, { redirect: "manual" });
		return fetch(String(back.headers.get("location")), {
			redirect: "manual",
			headers: { cookie: jarOf(start) },
		});
	};

	identity = {
		sub: "carol-123",
		email: "carol@example.com",
		email_verified: true,
		preferred_username: "carol",
		name: "Carol Example",
	};
	const callback = await run();
	expect(callback.status).toBe(302);
	expect(callback.headers.get("location")).toBe("/workspace/notepad");
	const cookie = `FOSSANTIR_SESSION=${cookiesOf(callback).FOSSANTIR_SESSION}`;
	const me = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie },
	}).then((r) => r.json());
	expect(me.username).toBe("carol");
	expect(me.displayName).toBe("Carol Example");

	const second = await run();
	const me2 = await fetch(`${origin}/multipass/api/me`, {
		headers: {
			cookie: `FOSSANTIR_SESSION=${cookiesOf(second).FOSSANTIR_SESSION}`,
		},
	}).then((r) => r.json());
	expect(me2.id).toBe(me.id);

	identity = {
		sub: "mallory",
		email: "mallory@evil.example",
		preferred_username: "mallory",
	};
	const blocked = await run();
	expect(blocked.headers.get("location")).toStartWith("/login/error?message=");
	expect(cookiesOf(blocked).FOSSANTIR_SESSION).toBeUndefined();

	const forged = await fetch(
		`${origin}/login/oidc/${provider.id}/callback?code=abc&state=forged`,
		{ redirect: "manual" },
	);
	expect(forged.headers.get("location")).toStartWith("/login/error?message=");
});

test("complete an oidc-only checkpoint reauthentication through the identity provider", async () => {
	const methods = await fetch(`${origin}/login/methods`).then((r) => r.json());
	const providerId = methods.oidc[0].id as string;
	identity = {
		sub: "carol-123",
		email: "carol@example.com",
		email_verified: true,
		preferred_username: "carol",
		name: "Carol Example",
	};
	const roundTrip = async (start: string, cookie: string) => {
		const begin = await fetch(start, { redirect: "manual", headers: { cookie } });
		expect(begin.status).toBe(302);
		const authorize = new URL(String(begin.headers.get("location")));
		const back = await fetch(authorize, { redirect: "manual" });
		const callback = await fetch(String(back.headers.get("location")), {
			redirect: "manual",
			headers: { cookie: [cookie, jarOf(begin)].filter(Boolean).join("; ") },
		});
		return { authorize, callback };
	};
	const signIn = await roundTrip(`${origin}/login/oidc/${providerId}`, "");
	const cookie = `FOSSANTIR_SESSION=${cookiesOf(signIn.callback).FOSSANTIR_SESSION}`;
	const id = crypto.randomUUID();
	const status = () =>
		fetch(
			`${origin}/checkpoints/api/checkpoints/reauthentication/isComplete?reauthenticationId=${id}`,
			{ headers: { cookie } },
		).then((r) => r.json());
	const popup = `${origin}/checkpoints/api/checkpoints/reauthentication/complete/${id}`;
	const page = await fetch(popup, { headers: { cookie, accept: "text/html" } });
	expect(page.status).toBe(401);
	const html = await page.text();
	expect(html).toContain(`/login/oidc/${providerId}?reauth=${id}`);
	expect(html).not.toContain('type="password"');
	expect(await status()).toEqual({ isComplete: false });

	const anonymous = await fetch(
		`${origin}/login/oidc/${providerId}?reauth=${id}`,
		{ redirect: "manual" },
	);
	expect(anonymous.headers.get("location")).toStartWith("/login/error?message=");
	const bad = await fetch(`${origin}/login/oidc/${providerId}?reauth=nope`, {
		redirect: "manual",
		headers: { cookie },
	});
	expect(bad.headers.get("location")).toStartWith("/login/error?message=");

	identity = { sub: "someone-else", email: "eve@example.com" };
	const wrong = await roundTrip(
		`${origin}/login/oidc/${providerId}?reauth=${id}`,
		cookie,
	);
	expect(wrong.callback.headers.get("location")).toStartWith(
		"/login/error?message=",
	);
	expect(await status()).toEqual({ isComplete: false });

	identity = {
		sub: "carol-123",
		email: "carol@example.com",
		email_verified: true,
	};
	const ok = await roundTrip(
		`${origin}/login/oidc/${providerId}?reauth=${id}`,
		cookie,
	);
	expect(ok.authorize.searchParams.get("prompt")).toBe("login");
	expect(ok.authorize.searchParams.get("max_age")).toBe("0");
	expect(ok.callback.status).toBe(302);
	expect(ok.callback.headers.get("location")).toBe(
		`/checkpoints/api/checkpoints/reauthentication/complete/${id}`,
	);
	expect(cookiesOf(ok.callback).FOSSANTIR_SESSION).toBeUndefined();
	expect(await status()).toEqual({ isComplete: true });
	const done = await fetch(popup, { headers: { cookie, accept: "text/html" } });
	expect(done.status).toBe(200);
	expect(await done.text()).toContain("Reauthentication complete");
});

test("sync mapped oidc groups on every sign-in", async () => {
	const group = (name: string) =>
		post("/fossantir/api/admin/groups", { name }, { cookie: admin.cookie }).then((r) => r.json());
	const eng = await group("sso-eng");
	const ops = await group("sso-ops");
	const provider = await post(
		"/fossantir/api/admin/providers",
		{
			displayName: "Groups IdP",
			config: {
				issuer: `http://localhost:${issuer.port}`,
				clientId: "fossantir-test",
				clientSecretRef: "env:MOCK_OIDC_SECRET",
				groupsClaim: "groups",
				groupMapping: { engineers: eng.id, operators: ops.id },
			},
		},
		{ cookie: admin.cookie },
	).then((r) => r.json());
	const signIn = async (groups: string[]) => {
		identity = { sub: "dave-1", email: "dave@example.com", preferred_username: "dave", groups };
		const start = await fetch(`${origin}/login/oidc/${provider.id}`, { redirect: "manual" });
		const back = await fetch(String(start.headers.get("location")), { redirect: "manual" });
		const done = await fetch(String(back.headers.get("location")), {
			redirect: "manual",
			headers: { cookie: jarOf(start) },
		});
		const me = await fetch(`${origin}/multipass/api/me`, {
			headers: { cookie: `FOSSANTIR_SESSION=${cookiesOf(done).FOSSANTIR_SESSION}` },
		}).then((r) => r.json());
		const all = await fetch(`${origin}/fossantir/api/admin/groups`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
		const member = (id: string) => all.find((g: { id: string }) => g.id === id).members.includes(me.id);
		return [member(eng.id), member(ops.id)];
	};
	expect(await signIn(["engineers", "unmapped"])).toEqual([true, false]);
	expect(await signIn(["operators"])).toEqual([false, true]);
	expect(await signIn([])).toEqual([false, false]);
});
