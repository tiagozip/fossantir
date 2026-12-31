import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
	server = await startServer("fossantir_test_loginpages", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const get = (path: string, headers: Record<string, string> = {}) =>
	fetch(`${server.origin}${path}`, { redirect: "manual", headers });

const pages = [
	"/login",
	"/login/passkey",
	"/login/expired",
	"/login/signed-out",
	"/login/error?message=oops",
	"/login?error=oops",
];
test("every auth page is free of the vendor name", async () => {
	for (const path of pages) {
		const response = await get(path);
		expect(response.status).toBe(200);
		const html = await response.text();
		expect(html).not.toMatch(/palantir/i);
		expect(html).toContain("fossantir");
	}
});

test("the auth page bundle and logo are free of the vendor name", async () => {
	for (const path of [
		"/login/app.js",
		"/login/app.css",
		"/login/logo.svg",
		"/favicon.ico",
	]) {
		const response = await get(path);
		expect(response.status).toBe(200);
		expect(await response.text()).not.toMatch(/palantir/i);
	}
});

test("error pages carry the message and expiry is told apart from signing out", async () => {
	expect(
		await (await get("/login/error?message=%3Cb%3Eoops")).text(),
	).toContain('data-message="&lt;b&gt;oops"');
	const anonymous = await get("/workspace/compass");
	expect(anonymous.headers.get("location")).toStartWith("/login?return=");
	const stale = await get("/workspace/compass", {
		cookie: "FOSSANTIR_SESSION=gone",
	});
	expect(stale.headers.get("location")).toStartWith("/login/expired?return=");
	const session = await login(server.origin, "root", "root password 1");
	const out = await get("/logout", { cookie: session.cookie });
	expect(out.headers.get("location")).toBe("/login/signed-out");
});
