import { afterAll, beforeAll, expect, test } from "bun:test";
import { login } from "./auth-server";
import { spawnServer } from "./ops-server";
import { capToken } from "../../scripts/cap-token.cjs";

let server: Awaited<ReturnType<typeof spawnServer>>;
let cookie = "";
let jwt = "";

beforeAll(async () => {
	server = await spawnServer("fossantir_big_prod_hardening_sec", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
		FOSSANTIR_MAX_JSON_BODY_BYTES: "2048",
	});
	const session = await login(server.origin, "root", "root password 1");
	cookie = session.cookie;
	jwt = session.jwt;
}, 480_000);

afterAll(async () => {
	await server.stop();
});

const loginWith = async (headers: Record<string, string>) =>
	fetch(`${server.origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin: server.origin, ...headers },
		body: JSON.stringify({ capToken: await capToken(server.origin), username: "root", password: "root password 1" }),
	});

test("the session cookie is HttpOnly and both auth cookies are SameSite", async () => {
	const response = await loginWith({});
	const cookies = response.headers.getSetCookie();
	expect(cookies.length).toBe(2);
	for (const value of cookies) {
		if (value.startsWith("FOSSANTIR_SESSION")) expect(value).toContain("HttpOnly");
		else expect(value).not.toContain("HttpOnly");
		expect(value).toContain("SameSite=Lax");
		expect(value).not.toContain("Secure");
	}
}, 240_000);

test("both auth cookies are Secure behind an https proxy", async () => {
	const response = await loginWith({ "x-forwarded-proto": "https" });
	const cookies = response.headers.getSetCookie();
	expect(cookies.length).toBe(2);
	for (const value of cookies) expect(value).toContain("Secure");
}, 240_000);

test("cookie writes from a foreign origin are refused and audited", async () => {
	const response = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, origin: "https://evil.example", "content-type": "application/json" },
		body: "{}",
	});
	expect(response.status).toBe(403);
	expect((await response.json()).parameters.reason).toBe("cross-site request refused");
	const blocked = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, "sec-fetch-site": "cross-site", "content-type": "application/json" },
		body: "{}",
	});
	expect(blocked.status).toBe(403);
}, 240_000);

test("cookie writes from the same origin and reads from anywhere still work", async () => {
	const same = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: "{}",
	});
	expect(same.status).toBe(405);
	const read = await fetch(`${server.origin}/fossantir/api/health`, {
		headers: { cookie, origin: "https://evil.example" },
	});
	expect(read.status).toBe(200);
}, 240_000);

test("bearer requests are not subject to the origin check", async () => {
	const response = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${jwt}`,
			origin: "https://evil.example",
			"content-type": "application/json",
		},
		body: "{}",
	});
	expect(response.status).toBe(405);
}, 240_000);

test("cross-site websocket upgrades with a session cookie are refused", async () => {
	const response = await fetch(`${server.origin}/code-assist-proxy/ws/api`, {
		headers: {
			cookie,
			origin: "https://evil.example",
			upgrade: "websocket",
			connection: "Upgrade",
			"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
			"sec-websocket-version": "13",
		},
	});
	expect(response.status).toBe(403);
}, 240_000);

test("json bodies over the cap get a 413, with and without content-length", async () => {
	const big = JSON.stringify({ pad: "x".repeat(5000) });
	const declared = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: big,
	});
	expect(declared.status).toBe(413);
	expect((await declared.json()).errorName).toBe("Default:RequestEntityTooLarge");
	const encoder = new TextEncoder();
	const chunked = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: new ReadableStream({
			start(controller) {
				for (let i = 0; i < 6; i++) controller.enqueue(encoder.encode("x".repeat(1000)));
				controller.close();
			},
		}),
		duplex: "half",
	} as RequestInit);
	expect(chunked.status).toBe(413);
	const small = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: "{}",
	});
	expect(small.status).toBe(405);
}, 240_000);

test("binary uploads keep the larger cap", async () => {
	const response = await fetch(`${server.origin}/fossantir/api/health`, {
		method: "POST",
		headers: { cookie, origin: server.origin, "content-type": "application/octet-stream" },
		body: new Uint8Array(100_000),
	});
	expect(response.status).toBe(405);
}, 240_000);
