import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_r18_csrf_cors_test", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	origin = server.origin;
	cookie = (await login(origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

const crossSite = {
	"sec-fetch-site": "cross-site",
	"sec-fetch-mode": "navigate",
	"sec-fetch-dest": "document",
};

test("a cross-site navigation cannot sign the user out", async () => {
	const victim = await login(origin, "root", "root password 1");
	const logout = await fetch(`${origin}/multipass/api/logout`, {
		headers: { cookie: victim.cookie, ...crossSite },
		redirect: "manual",
	});
	expect(logout.status).toBe(403);
	const stillIn = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: victim.cookie },
	});
	expect(stillIn.status).toBe(200);
	const own = await fetch(`${origin}/multipass/api/logout`, {
		headers: { cookie: victim.cookie, "sec-fetch-site": "same-origin" },
		redirect: "manual",
	});
	expect(own.status).toBe(302);
	const gone = await fetch(`${origin}/multipass/api/me`, {
		headers: { cookie: victim.cookie },
	});
	expect(gone.status).toBe(401);
});

test("a cross-site navigation cannot trigger a state-changing api get", async () => {
	const url = `${origin}/foundry-report/api/service/v0/generate-client-id`;
	const blocked = await fetch(url, { headers: { cookie, ...crossSite } });
	expect(blocked.status).toBe(403);
	const same = await fetch(url, {
		headers: { cookie, "sec-fetch-site": "same-origin" },
	});
	expect(same.status).toBe(200);
	expect((await same.json()).clientId).toBeTruthy();
	const bare = await fetch(url, { headers: { cookie } });
	expect(bare.status).toBe(200);
	for (const path of [
		"/interventions/api/record/visit",
		"/ai-fde/api/connector-administration/v1/connectors/construct-connector-instance-id",
	]) {
		const refused = await fetch(`${origin}${path}`, {
			headers: { cookie, origin: "https://evil.example" },
		});
		expect(refused.status).toBe(403);
		const allowed = await fetch(`${origin}${path}`, {
			headers: { cookie, origin },
		});
		expect(allowed.status).toBe(200);
	}
});

test("cross-site navigations to pages and the oauth consent screen still work", async () => {
	const page = await fetch(`${origin}/workspace/compass`, {
		headers: { cookie, ...crossSite },
	});
	expect(page.status).toBe(200);
	const authorize = await fetch(
		`${origin}/multipass/api/oauth2/authorize?client_id=none`,
		{ headers: { cookie, ...crossSite } },
	);
	expect(authorize.status).not.toBe(403);
});

test("bearer tokens are not subject to the fetch metadata check", async () => {
	const session = await login(origin, "root", "root password 1");
	const response = await fetch(
		`${origin}/foundry-report/api/service/v0/generate-client-id`,
		{ headers: { authorization: `Bearer ${session.jwt}`, ...crossSite } },
	);
	expect(response.status).toBe(200);
});

test("cors only answers for configured origins and never allows credentials", async () => {
	const preflight = await fetch(`${origin}/api/v2/datasets`, {
		method: "OPTIONS",
		headers: {
			origin: "https://evil.example",
			"access-control-request-method": "GET",
		},
	});
	expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
	const read = await fetch(`${origin}/api/v2/datasets`, {
		headers: { cookie, origin: "https://evil.example" },
	});
	expect(read.headers.get("access-control-allow-origin")).toBeNull();
	expect(read.headers.get("access-control-allow-credentials")).toBeNull();
});
