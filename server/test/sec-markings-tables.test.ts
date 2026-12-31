import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let datasetRid = "";
let tableRid = "";
let markingId = "";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_tables");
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
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zq-tables-payroll" })).json();
	datasetRid = dataset.rid;
	tableRid = datasetRid.replace("ri.foundry.main.dataset.", "ri.tables.main.table.");
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [
		{ salary: "999999", payroll_ssn: "A" },
		{ salary: "1", payroll_ssn: "B" },
	]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${datasetRid}`, {
		markingPatches: [{ markingId, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const paths: [string, string, unknown?][] = [
	["GET", `/tables/api/tables/<table>/schema`],
	["POST", `/tables/api/tables/<table>/schema`, { branchId: "master" }],
	["POST", `/tables/api/tables/<table>/statistics/summary`, { branchId: "master" }],
	["GET", `/tables/api/tables/<table>/versions`],
	["POST", `/tables/api/tables/<table>/versions`, { branchId: "master" }],
	["GET", `/tables/api/tables/<table>/connection`],
	["POST", `/tables/api/tables/batch/schema`, "<batch>"],
];

test("the tables api refuses a marked dataset the caller cannot read", async () => {
	for (const [method, template, body] of paths) {
		const path = template.replace("<table>", tableRid);
		const payload = body === "<batch>" ? [tableRid] : body;
		const response = await call(bobCookie, method, path, payload);
		const text = await response.text();
		expect(text).not.toContain("payroll_ssn");
		expect(text).not.toContain("999999");
		expect(text).not.toContain("transactionRid");
		if (response.status === 200) expect(text).not.toContain(datasetRid);
		else expect(JSON.parse(text).errorName).toBe("Default:PermissionDenied");
	}
});

test("the tables listing hides the marked dataset", async () => {
	const text = await (await call(bobCookie, "GET", "/tables/api/tables?limit=1000")).text();
	expect(text).not.toContain(tableRid);
	expect(text).not.toContain(datasetRid);
});

test("a user holding the marking reads the table schema and statistics", async () => {
	const me = await (await call(bobCookie, "GET", "/multipass/api/me")).json();
	await call(adminCookie, "POST", "/multipass/api/authz/markings/access/update", [
		{ markingId, principalIdsToGrant: [me.id], principalIdsToRevoke: [] },
	]);
	const schema = await (await call(bobCookie, "GET", `/tables/api/tables/${tableRid}/schema`)).json();
	expect(schema.fieldSchemaList.map((field: { name: string }) => field.name)).toContain("payroll_ssn");
	const summary = await (
		await call(bobCookie, "POST", `/tables/api/tables/${tableRid}/statistics/summary`, { branchId: "master" })
	).json();
	expect(summary.rowCount).toBe(2);
	expect(summary.columns.salary.max).toBe(999999);
});
