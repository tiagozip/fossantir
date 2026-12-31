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

const mcp = async (cookie: string, name: string, args: unknown) =>
	(
		await call(cookie, "POST", "/fossantir/mcp", {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name, arguments: args },
		})
	).text();

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_aiapis");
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
	const aliceId = (await (await call(adminCookie, "GET", "/multipass/api/me")).json()).id;
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [aliceId], principalIdsToRevoke: [] },
	]);
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zqaicovert" })).json();
	datasetRid = dataset.rid;
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [{ id: "1", covert_col: "TOPSECRET-AI" }]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${datasetRid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const leaks = (text: string) => ["covert_col", "TOPSECRET-AI"].filter((needle) => text.includes(needle));
const names = (text: string) => ["zqaicovert", datasetRid].filter((needle) => text.includes(needle));

test("the flat ai api hides a marked dataset", async () => {
	const responses: [string, Response][] = [
		["GET /datasets", await call(bobCookie, "GET", "/fossantir/api/ai/datasets")],
		["GET /datasets/:rid", await call(bobCookie, "GET", `/fossantir/api/ai/datasets/${datasetRid}`)],
		["POST /query", await call(bobCookie, "POST", "/fossantir/api/ai/query", { sql: "select * from zqaicovert" })],
		["POST /search", await call(bobCookie, "POST", "/fossantir/api/ai/search", { q: "zqaicov" })],
		["GET /catalog", await call(bobCookie, "GET", "/fossantir/api/ai/catalog")],
		["POST /sql", await call(bobCookie, "POST", "/fossantir/api/ai/sql", { query: "select * from zqaicovert" })],
	];
	for (const [label, response] of responses) {
		const text = await response.text();
		expect([label, ...leaks(text)]).toEqual([label]);
		if (label === "GET /datasets" || label === "GET /catalog" || label === "POST /search")
			expect([label, ...names(text)]).toEqual([label]);
	}
});

test("the mcp tools hide a marked dataset", async () => {
	for (const [name, args] of [
		["list_datasets", {}],
		["get_dataset_schema", { dataset: "zqaicovert" }],
		["search_resources", { query: "zqaicovert" }],
		["query_sql", { query: "select * from zqaicovert" }],
	] as [string, unknown][])
	{
		const text = await mcp(bobCookie, name, args);
		expect([name, ...leaks(text)]).toEqual([name]);
		if (name === "list_datasets" || name === "search_resources") expect([name, ...names(text)]).toEqual([name]);
	}
});

test("a user holding the marking still sees and queries the dataset", async () => {
	const query = await (await call(adminCookie, "POST", "/fossantir/api/ai/query", { sql: "select * from zqaicovert" })).text();
	expect(query).toContain("TOPSECRET-AI");
	const sql = await (await call(adminCookie, "POST", "/fossantir/api/ai/sql", { query: "select * from zqaicovert" })).text();
	expect(sql).toContain("TOPSECRET-AI");
	const catalog = await (await call(adminCookie, "GET", "/fossantir/api/ai/catalog")).text();
	expect(catalog).toContain("covert_col");
	expect(await mcp(adminCookie, "list_datasets", {})).toContain("zqaicovert");
	expect(await mcp(adminCookie, "get_dataset_schema", { dataset: "zqaicovert" })).toContain("covert_col");
});
