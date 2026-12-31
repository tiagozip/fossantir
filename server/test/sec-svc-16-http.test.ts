import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let userCookie = "";
let datasetRid = "";
let orgRid = "";

const as = (cookie: string, method: string, path: string, body?: unknown, contentType = "application/json") =>
	fetch(`${origin}${path}`, {
		method,
		headers: { origin, cookie, ...(body === undefined ? {} : { "content-type": contentType }) },
		body: body === undefined ? undefined : JSON.stringify(body),
	});

beforeAll(async () => {
	server = await startServer("fossantir_test_sec_svc_16");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", displayName: "Root", password: "root password 1" }),
	});
	expect(setup.status).toBe(200);
	adminCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	const created = await as(adminCookie, "POST", "/fossantir/api/admin/users", {
		username: "mallory",
		displayName: "Mallory",
		password: "mallory password 1",
	});
	expect(created.status).toBe(200);
	const mallory = await created.json();
	userCookie = (await login(origin, "mallory", "mallory password 1")).cookie;
	const dataset = await as(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "payroll" });
	expect(dataset.status).toBe(201);
	datasetRid = (await dataset.json()).rid;
	expect(
		(
			await as(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [
				{ person: "root", salary: "hunter2" },
			])
		).status,
	).toBe(200);
	const organization = await as(adminCookie, "POST", "/fossantir/api/organizations", { name: "mallory only" });
	expect(organization.status).toBe(200);
	orgRid = (await organization.json()).rid;
	expect(
		(await as(adminCookie, "PUT", `/fossantir/api/organizations/${encodeURIComponent(orgRid)}/members`, { members: [mallory.id] })).status,
	).toBe(200);
	const me = await (await as(adminCookie, "GET", "/multipass/api/me")).json();
	const home = await (await as(adminCookie, "POST", "/fossantir/api/organizations", { name: "root only" })).json();
	expect(
		(await as(adminCookie, "PUT", `/fossantir/api/organizations/${encodeURIComponent(home.rid)}/members`, { members: [me.id] })).status,
	).toBe(200);
}, 180000);

afterAll(async () => {
	await server?.stop();
});

test("a confined user cannot read another organization's rows through the data proxy", async () => {
	for (const contentType of ["application/json", "text/plain", "application/x-www-form-urlencoded"]) {
		const res = await as(userCookie, "POST", "/foundry-data-proxy/api/dataproxy/query", { datasetRid }, contentType);
		expect(res.status).toBe(404);
		expect(await res.text()).not.toContain("hunter2");
	}
	const own = await as(adminCookie, "POST", "/foundry-data-proxy/api/dataproxy/query", { datasetRid });
	expect(own.status).toBe(200);
	expect(await own.text()).toContain("hunter2");
});

test("a confined user cannot tag or enumerate another organization's dataset", async () => {
	const tagged = await as(userCookie, "POST", `/fossantir/api/tags/${datasetRid}`, { tag: "mine" }, "text/plain");
	expect(tagged.status).toBe(404);
	const listed = await as(userCookie, "GET", "/fossantir/api/tags");
	expect(await listed.text()).not.toContain(datasetRid);
	const indexed = await as(userCookie, "POST", "/fossantir/api/search-index/query", { query: "payroll" });
	expect(await indexed.text()).not.toContain(datasetRid);
});

test("admin-only fossantir apis stay closed to an ordinary user", async () => {
	for (const path of ["/fossantir/api/metrics", "/fossantir/api/health-detail", "/fossantir/api/query-log", "/fossantir/api/organizations", `/fossantir/api/organizations/${encodeURIComponent(orgRid)}/members`]) {
		expect((await as(userCookie, "GET", path)).status).toBe(403);
	}
	expect((await as(userCookie, "POST", "/fossantir/api/retention/sweep", {})).status).toBe(403);
	expect((await as(userCookie, "PUT", "/fossantir/api/settings", { logo: "pltcorp" })).status).toBe(403);
	expect((await as(userCookie, "POST", "/fossantir/api/query-log", { sql: "select 1" })).status).toBe(403);
});

test("a long table name pattern does not stall the server", async () => {
	const started = Date.now();
	const res = await as(userCookie, "GET", `/foundry-data-proxy/api/dataproxy/tables?tableNamePattern=${"%".repeat(30)}zz`);
	expect(res.status).toBe(200);
	expect(Date.now() - started).toBeLessThan(5000);
});
