import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let datasetRid = "";
let markingId = "";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_search");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	adminCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	await call(adminCookie, "POST", "/fossantir/api/admin/users", { username: "bob", displayName: "Bob", password: "bob password 1" });
	bobCookie = (await login(origin, "bob", "bob password 1")).cookie;
	const category = await (await call(adminCookie, "POST", "/multipass/api/authz/markings/categories/v2", { displayName: "Sens" })).json();
	const marking = await (
		await call(adminCookie, "POST", `/multipass/api/authz/markings/categories/${category.category.id}/markings/v2`, {
			displayName: "Secret",
			principalIdsToGrant: [],
		})
	).json();
	markingId = marking.marking.id;
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zq-hidden-payroll" })).json();
	datasetRid = dataset.rid;
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [{ id: "1", ssn: "TOPSECRET-123" }]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${datasetRid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const search = "/foundry-search/api";

const bodies: [string, unknown][] = [
	[`${search}/compass/v0/search`, { query: { text: "zq-hidden-payroll" } }],
	[`${search}/compass/v2/search`, { query: { textQuery: { text: "zq-hidden-payroll" } }, fetchFields: "ALL" }],
	[`${search}/compass/v2/search`, { query: { textQuery: { text: "zq-hidden-payroll" } } }],
	[`${search}/compass/v2/search-and-get-rids`, { query: { textQuery: { text: "zq-hidden-payroll" } } }],
	[`${search}/monocle/v0/search`, { limit: 5000 }],
	[`${search}/compass/v0/list-resources-with-path-prefix`, { pathPrefix: "/" }],
];

test("a user without the marking cannot find the marked dataset through foundry-search", async () => {
	for (const [path, body] of bodies) {
		const text = await (await call(bobCookie, "POST", path, body)).text();
		expect(text).not.toContain(datasetRid);
		expect(text).not.toContain("zq-hidden-payroll");
	}
});

test("search totals and aggregates do not count resources the user cannot see", async () => {
	const v0 = await (await call(bobCookie, "POST", `${search}/compass/v0/search`, { query: { text: "zq-hidden-payroll" } })).json();
	expect(v0.totalHits).toBe(0);
	const v2 = await (
		await call(bobCookie, "POST", `${search}/compass/v2/search-and-get-rids`, { query: { textQuery: { text: "zq-hidden-payroll" } } })
	).json();
	expect(v2.totalHits).toBe(0);
	const byType = await (
		await call(bobCookie, "POST", `${search}/compass/v0/aggregate-resource-type`, { searchQuery: { text: "zq-hidden-payroll" } })
	).json();
	expect(byType.statistics).toEqual({});
	const byField = await (
		await call(bobCookie, "POST", `${search}/compass/v0/aggregate-field`, {
			searchQuery: { text: "zq-hidden-payroll" },
			aggregateFields: ["RESOURCE_TYPE_FIELD"],
		})
	).json();
	expect(byField[0].statistics).toEqual({});
});

test("a user holding the marking still finds the dataset", async () => {
	const me = await (await call(bobCookie, "GET", "/multipass/api/me")).json();
	const grant = await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [me.id], principalIdsToRevoke: [] },
	]);
	expect(grant.status).toBeLessThan(300);
	const found = await (await call(bobCookie, "POST", `${search}/compass/v0/search`, { query: { text: "zq-hidden-payroll" } })).json();
	expect(found.totalHits).toBe(1);
	expect(found.result[0].result.rid).toBe(datasetRid);
});
