import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { capToken } from "../../scripts/cap-token.cjs";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = "";
let userinfo: Record<string, unknown> = {};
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
			if (grants.get(String(form.get("code"))) !== challenge)
				return Response.json({ error: "invalid_grant" }, { status: 400 });
			return Response.json({ access_token: "oauth-access", token_type: "Bearer" });
		}
		if (url.pathname === "/me") return Response.json(userinfo);
		return new Response("not found", { status: 404 });
	},
});

beforeAll(async () => {
	server = await startServer("fossantir_test_login_flow_security", {
		FOSSANTIR_LOGIN_USER_LIMIT: "3",
	});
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

const call = (path: string, cookie: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", origin, cookie },
		body: body === undefined ? undefined : JSON.stringify(body),
		redirect: "manual",
	});

const addProvider = async (config: Record<string, unknown> = {}) => {
	const base = `http://localhost:${provider.port}`;
	return call("/fossantir/api/admin/providers", admin, {
		displayName: "Mock",
		config: {
			protocol: "oauth2",
			authorizationEndpoint: `${base}/authorize`,
			tokenEndpoint: `${base}/token`,
			userinfoEndpoint: `${base}/me`,
			clientId: "mock-client",
			scopes: ["identify"],
			subjectClaim: "id",
			usernameClaim: "username",
			emailVerifiedClaim: "verified",
			...config,
		},
	}).then((r) => r.json());
};

const begin = async (id: string) => {
	const start = await fetch(`${origin}/login/oidc/${id}`, { redirect: "manual" });
	const jar = start.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");
	const back = await fetch(String(start.headers.get("location")), { redirect: "manual" });
	return { jar, callback: String(back.headers.get("location")) };
};

test("an oidc callback only completes in the browser that started it", async () => {
	const created = await addProvider();
	userinfo = { id: "u-csrf", username: "attacker-idp", email: "", verified: false };
	const attack = await begin(created.id);
	const victim = await fetch(attack.callback, { redirect: "manual" });
	expect(victim.headers.get("location")).toStartWith("/login/error?message=");
	expect(cookiesOf(victim).FOSSANTIR_SESSION).toBeUndefined();

	const second = await begin(created.id);
	const owner = await fetch(second.callback, { redirect: "manual", headers: { cookie: second.jar } });
	expect(owner.headers.get("location")).toBe("/workspace/compass");
	expect(cookiesOf(owner).FOSSANTIR_SESSION).toBeTruthy();
});

test("parallel wrong passwords cannot get past the per-user lockout", async () => {
	await call("/fossantir/api/admin/users", admin, { username: "race", password: "race password 1" });
	const tokens = await Promise.all(Array.from({ length: 12 }, () => capToken(origin)));
	const statuses = await Promise.all(
		tokens.map((token) =>
			fetch(`${origin}/login/password`, {
				method: "POST",
				headers: { "content-type": "application/json", origin },
				body: JSON.stringify({ capToken: token, username: "race", password: "wrong password" }),
			}).then((r) => r.status),
		),
	);
	expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(3);
	expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(9);
	const locked = await login(origin, "race", "race password 1");
	expect(locked.response.status).toBe(429);
});

const signInWith = async (id: string) => {
	const flow = await begin(id);
	return fetch(flow.callback, { redirect: "manual", headers: { cookie: flow.jar } });
};

test("an unverified email does not satisfy the domain allowlist", async () => {
	const allowed = await addProvider({ allowedEmailDomains: ["corp.example"] });
	userinfo = { id: "u-nonauth", username: "nauth", email: "boss@corp.example", verified: false };
	const refused = await signInWith(allowed.id);
	expect(refused.headers.get("location")).toStartWith("/login/error?message=");
	expect(cookiesOf(refused).FOSSANTIR_SESSION).toBeUndefined();

	userinfo = { id: "u-auth", username: "auth", email: "boss@corp.example", verified: true };
	const accepted = await signInWith(allowed.id);
	expect(cookiesOf(accepted).FOSSANTIR_SESSION).toBeTruthy();
});

test("an unverified email is not stored on a new account, so it cannot pre-claim a real owner's address", async () => {
	const squat = await addProvider();
	const real = await addProvider();
	userinfo = { id: "u-squat", username: "squatter", email: "ceo@corp.example", verified: false };
	const squatted = await signInWith(squat.id);
	const squatterSession = `FOSSANTIR_SESSION=${cookiesOf(squatted).FOSSANTIR_SESSION}`;
	const squatterMe = await call("/multipass/api/me", squatterSession).then((r) => r.json());
	expect(squatterMe.username).toBe("squatter");
	expect(squatterMe.email ?? "").toBe("");

	userinfo = { id: "u-ceo", username: "ceo", email: "ceo@corp.example", verified: true };
	const ceoSession = `FOSSANTIR_SESSION=${cookiesOf(await signInWith(real.id)).FOSSANTIR_SESSION}`;
	const ceoMe = await call("/multipass/api/me", ceoSession).then((r) => r.json());
	expect(ceoMe.username).toBe("ceo");
	expect(ceoMe.id).not.toBe(squatterMe.id);
	expect((await call("/multipass/api/me", squatterSession).then((r) => r.json())).id).toBe(squatterMe.id);
});

test("the auth pages only carry a same-site return target", async () => {
	for (const evil of ["//evil.example", "https://evil.example", "/\\evil.example", "javascript:alert(1)"]) {
		for (const path of ["/login?setup=1", "/login/expired", "/login/2fa", "/login/passkey"]) {
			const page = await fetch(`${origin}${path}${path.includes("?") ? "&" : "?"}return=${encodeURIComponent(evil)}`, {
				headers: { cookie: admin },
			}).then((r) => r.text());
			expect(page).toContain('data-return="/workspace/compass"');
			expect(page).not.toContain("evil.example");
		}
	}
	const ok = await fetch(`${origin}/login/expired?return=%2Fworkspace%2Fnotepad`).then((r) => r.text());
	expect(ok).toContain('data-return="/workspace/notepad"');
});
