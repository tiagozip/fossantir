import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";
import { directoryRid } from "../services/stargate";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let cookie = "";

const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
	fetch(`${origin}/stargate/api${path}`, {
		method,
		headers: { "content-type": "application/json", origin, cookie, ...headers },
		body: body === undefined ? undefined : JSON.stringify(body),
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_stargate");
	origin = server.origin;
	await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", password: "root password 1" }),
	});
	cookie = (await login(origin, "root", "root password 1")).cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
});

test("directory is a single record that cannot be created or deleted", async () => {
	const list = await call("/user-directories").then((r) => r.json());
	expect(list.values).toHaveLength(1);
	expect(list.values[0].rid).toBe(directoryRid);
	expect(list.values[0].userCount).toBe(1);
	expect((await call("/user-directories", "POST", { name: "x" })).status).toBe(409);
	expect((await call(`/user-directories/${directoryRid}`, "DELETE")).status).toBe(409);
	expect((await call("/user-directories/ri.stargate..user-directory.nope")).status).toBe(404);
	const renamed = await call(`/user-directories/${directoryRid}`, "PUT", { name: "Main" }).then((r) => r.json());
	expect(renamed.name).toBe("Main");
	expect((await call(`/user-directories/${directoryRid}`, "PUT", {})).status).toBe(400);
});

test("users created through stargate can sign in, and disabling blocks sign-in", async () => {
	const base = `/user-directories/${directoryRid}/users`;
	const created = await call(base, "POST", {
		email: "jane.doe@example.com",
		givenName: "Jane",
		familyName: "Doe",
		password: "jane password 1",
	});
	expect(created.status).toBe(200);
	const jane = await created.json();
	expect(jane.username).toBe("jane.doe");
	expect(jane.displayName).toBe("Jane Doe");
	expect(jane.rid).toBe(`ri.stargate..user.${jane.id}`);
	expect((await call(base, "POST", { email: "jane.doe@example.com" })).status).toBe(409);
	expect((await call(base, "POST", "nope")).status).toBe(400);

	const session = await login(origin, "jane.doe", "jane password 1");
	expect(session.response.status).toBe(200);
	const me = await fetch(`${origin}/multipass/api/me`, { headers: { cookie: session.cookie } }).then((r) => r.json());
	expect(me.username).toBe("jane.doe");

	const asJane = await call(base, "GET", undefined, { cookie: session.cookie });
	expect(asJane.status).toBe(403);

	const list = await call(base).then((r) => r.json());
	expect(list.values.map((u: { username: string }) => u.username).sort()).toEqual(["jane.doe", "root"]);
	const paged = await call(`${base}?pageSize=1`).then((r) => r.json());
	expect(paged.values).toHaveLength(1);
	expect(paged.nextPageToken).toBe("1");

	const patched = await call(`${base}/${jane.rid}`, "PUT", { givenName: "Janet", enabled: false }).then((r) => r.json());
	expect(patched.displayName).toBe("Janet");
	expect(patched.state).toBe("USER_DISABLED");
	expect((await login(origin, "jane.doe", "jane password 1")).response.status).not.toBe(200);

	const enabled = await call(`${base}/${jane.id}`, "PUT", { enabled: true }).then((r) => r.json());
	expect(enabled.enabled).toBe(true);
	expect((await login(origin, "jane.doe", "jane password 1")).response.status).toBe(200);

	expect((await call(`${base}/${jane.id}`, "PUT", { isAdmin: "yes" })).status).toBe(400);
	expect((await call(`${base}/${jane.id}`, "PUT", { groups: ["00000000-0000-0000-0000-000000000000"] })).status).toBe(404);

	expect((await call(`${base}/${jane.rid}`, "DELETE")).status).toBe(204);
	expect((await call(`${base}/${jane.rid}`)).status).toBe(404);
	expect((await login(origin, "jane.doe", "jane password 1")).response.status).not.toBe(200);
});

test("admins cannot disable or delete themselves", async () => {
	const base = `/user-directories/${directoryRid}/users`;
	const users = await call(base).then((r) => r.json());
	const root = users.values[0];
	expect((await call(`${base}/${root.id}`, "PUT", { enabled: false })).status).toBe(409);
	expect((await call(`${base}/${root.id}`, "DELETE")).status).toBe(409);
});

test("identity providers are configured through stargate", async () => {
	const base = `/user-directories/${directoryRid}/identity-providers`;
	const list = await call(base).then((r) => r.json());
	expect(list.values.map((p: { id: string }) => p.id)).toEqual(["password", "passkey"]);
	const created = await call(base, "POST", {
		displayName: "Corp SSO",
		config: { issuer: "https://idp.example.com", clientId: "fossantir", clientSecretRef: "env:IDP_SECRET" },
	});
	expect(created.status).toBe(200);
	const provider = await created.json();
	expect(provider.type).toBe("oidc");
	expect(provider.config.issuer).toBe("https://idp.example.com");
	expect((await fetch(`${origin}/login/methods`).then((r) => r.json())).oidc).toHaveLength(1);

	expect((await call(base, "POST", { displayName: "Bad", config: { issuer: "nope", clientId: "x" } })).status).toBe(400);
	expect((await call(base, "POST", { displayName: "Leak", config: { issuer: "https://a.example.com", clientId: "x", clientSecretRef: "hunter2" } })).status).toBe(400);

	const off = await call(`${base}/${provider.rid}`, "PUT", { enabled: false }).then((r) => r.json());
	expect(off.enabled).toBe(false);
	expect((await fetch(`${origin}/login/methods`).then((r) => r.json())).oidc).toHaveLength(0);
	expect((await call(`${base}/password`, "DELETE")).status).toBe(409);
	expect((await call(`${base}/${provider.id}`, "DELETE")).status).toBe(204);
	expect((await call(`${base}/${provider.id}`)).status).toBe(404);
});
