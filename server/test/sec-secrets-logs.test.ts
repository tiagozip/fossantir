import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let admin = { cookie: "", jwt: "" };
let mallory = { cookie: "", jwt: "" };

const post = (path: string, body: unknown, cookie: string) =>
	fetch(`${origin}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json", origin, cookie },
		body: JSON.stringify(body),
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_secrets_logs", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "secrets audit password",
	});
	origin = server.origin;
	admin = await login(origin, "admin", "secrets audit password");
	const created = await post(
		"/fossantir/api/admin/users",
		{ username: "mallory", password: "mallory password 1" },
		admin.cookie,
	);
	expect(created.status).toBe(200);
	mallory = await login(origin, "mallory", "mallory password 1");
	expect(mallory.cookie).not.toContain("undefined");
}, 180_000);

afterAll(() => server.stop());

test("third party application clients never expose their client secret", async () => {
	const created = await post(
		"/third-party-application-service/api/clients",
		{ displayName: "audit client", clientType: "CONFIDENTIAL" },
		admin.cookie,
	);
	expect(created.status).toBe(200);
	const client = await created.json();
	expect(client.clientSecret).toBeString();

	const listed = await fetch(`${origin}/third-party-application-service/api/clients`, {
		headers: { cookie: mallory.cookie },
	});
	expect(listed.status).toBe(200);
	expect(await listed.text()).not.toContain(client.clientSecret);
	const adminList = await fetch(`${origin}/third-party-application-service/api/clients`, {
		headers: { cookie: admin.cookie },
	}).then((r) => r.text());
	expect(adminList).toContain(client.rid);
	expect(adminList).not.toContain(client.clientSecret);

	const single = await fetch(
		`${origin}/third-party-application-service/api/clients/${encodeURIComponent(client.rid)}`,
		{ headers: { cookie: mallory.cookie } },
	);
	expect(await single.text()).not.toContain(client.clientSecret);

	const rotated = await post(
		`/third-party-application-service/api/clients/${encodeURIComponent(client.rid)}/rotate-secret`,
		{},
		mallory.cookie,
	);
	expect(rotated.status).toBe(403);
});

test("oauth2 client webhook tokens stay with their owner", async () => {
	const adminId = "78cdaabc-5f0d-49d8-a4c1-5251f635f027";
	const created = await post(
		"/oauth2-clients/api/clients",
		{ name: "audit outbound", tokenEndpoint: `${origin}/oauth2-clients/api/token`, externalClientSecret: "upstream-secret-value" },
		admin.cookie,
	);
	expect(created.status).toBe(200);
	const client = await created.json();
	expect(JSON.stringify(client)).not.toContain("upstream-secret-value");
	const authorized = await fetch(
		`${origin}/oauth2-clients/api/v0/clients/${encodeURIComponent(client.rid)}/authorization`,
		{
			method: "PUT",
			headers: { "content-type": "application/json", origin, cookie: admin.cookie },
			body: JSON.stringify({ authorizationCode: "owner-code" }),
		},
	);
	expect(authorized.status).toBe(204);
	const tokenUrl = `${origin}/oauth2-clients/api/v0/clients/${encodeURIComponent(client.rid)}/user/${adminId}/webhook/ri.webhooks.main.webhook.audit/token`;
	const own = await fetch(tokenUrl, { headers: { cookie: admin.cookie } });
	expect(own.status).toBe(200);
	expect((await own.json()).accessToken).toBe("tok-owner-code");
	const stolen = await fetch(tokenUrl, { headers: { cookie: mallory.cookie } });
	expect(stolen.status).toBe(403);
	expect(await stolen.text()).not.toContain("tok-owner-code");
});
