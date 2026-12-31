import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
const password = "cookie flag password";

beforeAll(async () => {
	server = await startServer("fossantir_test_cookie_flags", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: password,
		FOSSANTIR_TRUST_PROXY: "1",
	});
}, 180_000);

afterAll(() => server.stop());

const tokenCookies = (response: Response) =>
	response.headers.getSetCookie().filter((cookie) => cookie.startsWith("PALANTIR_TOKEN="));

test("the client token cookie keeps Secure behind a tls terminating proxy", async () => {
	const session = await login(server.origin, "admin", password);
	const proxied = { cookie: session.cookie, "x-forwarded-proto": "https", "x-forwarded-host": "fossantir.example" };
	const refreshed = await fetch(`${server.origin}/multipass/api/token/cookie`, {
		method: "POST",
		headers: { ...proxied, "content-type": "application/json", origin: "https://fossantir.example" },
		body: JSON.stringify({}),
	});
	expect(refreshed.status).toBe(200);
	const issued = tokenCookies(refreshed);
	expect(issued).toHaveLength(1);
	expect(issued[0]).toContain("Secure");

	const shell = await fetch(`${server.origin}/workspace/compass`, { headers: proxied });
	expect(shell.status).toBe(200);
	const shellCookies = tokenCookies(shell);
	expect(shellCookies).toHaveLength(1);
	expect(shellCookies[0]).toContain("Secure");
});
