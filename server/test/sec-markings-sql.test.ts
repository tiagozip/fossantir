import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let markingId = "";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_sql");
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
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zqsqlcovert" })).json();
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${dataset.rid}/rows`, [{ id: "1", note: "TOPSECRET-SQL" }]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${dataset.rid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const query = (cookie: string, sql: string, resultMode = "SYNC") =>
	call(cookie, "POST", "/foundry-sql-server/api/queries/query", { querySpec: { query: sql }, executionParams: { resultMode } });

test("show tables omits a marked dataset the caller cannot read", async () => {
	const own = await (await query(adminCookie, "show tables")).text();
	expect(own.includes("zqsqlcovert")).toBe(true);
	const response = await query(bobCookie, "show tables");
	expect(response.status).toBe(200);
	expect((await response.text()).includes("zqsqlcovert")).toBe(false);
});

test("sql history is per user", async () => {
	await query(adminCookie, "select note from zqsqlcovert where note = 'TOPSECRET-LITERAL'");
	const mine = await (await call(adminCookie, "GET", "/foundry-sql-server/api/user-history")).text();
	expect(mine.includes("TOPSECRET-LITERAL")).toBe(true);
	const theirs = await (await call(bobCookie, "GET", "/foundry-sql-server/api/user-history")).text();
	expect(theirs.includes("TOPSECRET-LITERAL")).toBe(false);
	expect(theirs.includes("zqsqlcovert")).toBe(false);
});

test("another user's query handle does not return its rows", async () => {
	const started = await (await query(adminCookie, "select * from zqsqlcovert", "ASYNC")).json();
	const queryId = started.queryId as string;
	expect(queryId).toBeTruthy();
	const own = await call(adminCookie, "POST", "/foundry-sql-server/api/queries/results", { queryId });
	expect((await own.text()).includes("TOPSECRET-SQL")).toBe(true);
	for (const path of ["/queries/results", "/queries/stream", "/queries/status"]) {
		const response = await call(bobCookie, "POST", `/foundry-sql-server/api${path}`, { queryId });
		const text = Buffer.from(await response.arrayBuffer()).toString("latin1");
		expect(text.includes("TOPSECRET-SQL")).toBe(false);
	}
	const multi = await call(bobCookie, "POST", "/foundry-sql-server/api/queries/multi-stream", [{ queryId }]);
	expect(Buffer.from(await multi.arrayBuffer()).toString("latin1").includes("TOPSECRET-SQL")).toBe(false);
	const cancel = await call(bobCookie, "POST", "/foundry-sql-server/api/queries/cancel", { queryId });
	expect(cancel.status).toBe(404);
	expect((await (await call(adminCookie, "POST", "/foundry-sql-server/api/queries/results", { queryId })).text()).includes("TOPSECRET-SQL")).toBe(true);
});
