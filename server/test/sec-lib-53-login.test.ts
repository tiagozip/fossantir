import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const admin = { cookie: "" };

const req = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { "content-type": "application/json", origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_lib_53_login", { FOSSANTIR_LOGIN_USER_LIMIT: "3" });
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", displayName: "Root", password: "root password 1" }),
	});
	admin.cookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	await req(admin.cookie, "POST", "/fossantir/api/admin/users", { username: "dave", displayName: "dave", password: "dave password 1" });
}, 200000);
afterAll(() => server?.stop());

test("the account password change refuses to be used as a password guessing oracle", async () => {
	const { cookie } = await login(origin, "dave", "dave password 1");
	const statuses: number[] = [];
	for (let i = 0; i < 6; i++) {
		const response = await req(cookie, "POST", "/login/account/password", { current: `guess ${i}`, next: "new password 123" });
		statuses.push(response.status);
	}
	expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
	expect(statuses.slice(3)).toEqual([429, 429, 429]);
	const right = await req(cookie, "POST", "/login/account/password", { current: "dave password 1", next: "new password 123" });
	expect(right.status).toBe(429);
	const other = await login(origin, "dave", "dave password 1");
	expect(other.response.status).toBe(200);
});
