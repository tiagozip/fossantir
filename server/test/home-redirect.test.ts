import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_home_redirect");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({
			username: "admin",
			displayName: "Admin",
			password: "admin password 1",
		}),
	});
	cookie = (await login(origin, "admin", "admin password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("/workspace/home redirects to the Compass home route", async () => {
	const response = await fetch(`${origin}/workspace/home?tab=files`, {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});
	expect(response.status).toBe(302);
	expect(response.headers.get("location")).toBe("/workspace/compass/home?tab=files");
});

test("/workspace/home/ redirects to the Compass home route", async () => {
	const response = await fetch(`${origin}/workspace/home/`, {
		headers: { cookie, accept: "text/html" },
		redirect: "manual",
	});
	expect(response.status).toBe(302);
	expect(response.headers.get("location")).toBe("/workspace/compass/home");
});
