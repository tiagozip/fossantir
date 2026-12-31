import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
const password = "revocation password";

beforeAll(async () => {
	server = await startServer("fossantir_test_session_revocation", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: password,
	});
}, 180_000);

afterAll(() => server.stop());

const call = (path: string, cookie: string, method = "GET", body?: unknown) =>
	fetch(`${server.origin}${path}`, {
		method,
		headers: { cookie, origin: server.origin, "content-type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});

const whoami = (headers: Record<string, string>) => fetch(`${server.origin}/multipass/api/whoami`, { headers });

test("ending another session from the account page takes effect at once", async () => {
	const one = await login(server.origin, "admin", password);
	const two = await login(server.origin, "admin", password);
	expect((await whoami({ cookie: two.cookie })).status).toBe(200);
	expect((await whoami({ authorization: `Bearer ${two.jwt}` })).status).toBe(200);
	const state = await call("/login/account/state", one.cookie).then((r) => r.json());
	const other = state.sessions.find((s: { current: boolean }) => !s.current);
	expect((await call(`/login/account/sessions/${other.id}`, one.cookie, "DELETE")).status).toBe(200);
	expect((await whoami({ cookie: two.cookie })).status).toBe(401);
	expect((await whoami({ authorization: `Bearer ${two.jwt}` })).status).toBe(401);
	expect((await whoami({ cookie: one.cookie })).status).toBe(200);
});

test("changing the password ends every other session at once", async () => {
	const one = await login(server.origin, "admin", password);
	const two = await login(server.origin, "admin", password);
	expect((await whoami({ cookie: two.cookie })).status).toBe(200);
	expect((await whoami({ authorization: `Bearer ${two.jwt}` })).status).toBe(200);
	const changed = await call("/login/account/password", one.cookie, "POST", { current: password, next: "revocation password 2" });
	expect(changed.status).toBe(200);
	expect((await whoami({ cookie: two.cookie })).status).toBe(401);
	expect((await whoami({ authorization: `Bearer ${two.jwt}` })).status).toBe(401);
	expect((await whoami({ cookie: one.cookie })).status).toBe(200);
});
