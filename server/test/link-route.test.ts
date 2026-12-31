import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_link_route", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("/workspace/link is a placeholder url that redirects to the Compass home", async () => {
	const response = await fetch(`${server.origin}/workspace/link`, {
		headers: { cookie },
	});
	expect(response.status).toBe(200);
	expect(new URL(response.url).pathname).toBe("/workspace/compass/home");
	const html = await response.text();
	expect(html).toContain("shell-application");
	expect(html).toContain("/assets/content-addressable-storage/frontend/");
	expect(html).not.toContain("link.html");
});
