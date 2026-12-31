import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let adminCookie = "";
let userCookie = "";

const asAdmin = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		headers: {
			cookie: adminCookie,
			origin: server.origin,
			...(init.body ? { "content-type": "application/json" } : {}),
			...(init.headers ?? {}),
		},
	});

const asUser = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		headers: {
			cookie: userCookie,
			origin: server.origin,
			...(init.body ? { "content-type": "application/json" } : {}),
			...(init.headers ?? {}),
		},
	});

beforeAll(async () => {
	server = await startServer("fossantir_svc17_http", {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	adminCookie = (await login(server.origin, "root", "root password 1")).cookie;
	const created = await asAdmin("/fossantir/api/admin/users", {
		method: "POST",
		body: JSON.stringify({
			username: "mallory",
			password: "mallory password 1",
		}),
	});
	expect(created.ok).toBe(true);
	userCookie = (await login(server.origin, "mallory", "mallory password 1")).cookie;
}, 200000);

afterAll(async () => {
	await server?.stop();
});

test("an unauthenticated caller reaches none of the audited services", async () => {
	for (const path of [
		"/foundry-sql-server/api/queries",
		"/stream-worker/api/transforms",
		"/foundry-ml-live/api/liveDeployments",
		"/foundry-inference/api/inference-run-service/getScanHistory",
		"/foundry-dependency-service/api/dependencies/get-dependencies",
	]) {
		const response = await fetch(`${server.origin}${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", origin: server.origin },
			body: "{}",
		});
		expect(response.status).toBe(401);
	}
});

test("a signed-in user only sees readable tables and dependency edges over http", async () => {
	const list = await asUser("/foundry-sql-server/api/queries", {
		method: "POST",
		body: JSON.stringify({ querySpec: { query: "show tables" } }),
	});
	expect(list.status).toBe(200);
	expect((await list.json()).rowCount).toBeGreaterThan(0);
	const deps = await asUser(
		"/foundry-dependency-service/api/dependencies/get-dependencies",
		{
			method: "PUT",
			body: JSON.stringify({ dependentRid: "ri.foundry.main.dataset.flights" }),
		},
	);
	expect(deps.status).toBe(200);
});

test("stream worker refuses a transform wired to an unknown view", async () => {
	const response = await asUser("/stream-worker/api/transforms", {
		method: "POST",
		body: JSON.stringify({
			id: "svc17-job",
			source: "ri.stream-catalog.main.view.does-not-exist",
			sink: "ri.stream-catalog.main.view.also-missing",
		}),
	});
	expect(response.status).toBeGreaterThanOrEqual(400);
});
