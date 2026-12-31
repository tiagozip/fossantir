import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const admin = { cookie: "", id: "" };
const alice = { cookie: "", id: "" };
const bob = { cookie: "", id: "" };
const mallory = { cookie: "", id: "" };
let project = "";
let aliceDoc = "";
let aliceDataset = "";

const req = (u: { cookie: string }, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie: u.cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

const pad = () => Array.from({ length: 600 }, (_, i) => `ri.pad.main.filler.${i}`);
const R1 = ":!!!9~1000";
const C1 = ":!!!9~1001";

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_svc_19_furnace", { FOSSANTIR_ENFORCE_AUTHZ: "1" });
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", displayName: "Root", password: "root password 1" }),
	});
	admin.cookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	for (const [u, name] of [[alice, "alice"], [bob, "bob"], [mallory, "mallory"]] as const) {
		await req(admin, "POST", "/fossantir/api/admin/users", { username: name, displayName: name, password: `${name} password 1` });
		u.cookie = (await login(origin, name, `${name} password 1`)).cookie;
		u.id = (await req(u, "GET", "/multipass/api/me").then((r) => r.json())).id;
	}
	const created = await req(alice, "POST", "/compass/api/hierarchy/projects", { name: `p-${crypto.randomUUID().slice(0, 8)}`, namespaceRid: "ri.compass.main.folder.0" });
	const body = await created.json();
	project = (body.resource?.rid ?? body.rid) as string;
	const share = await req(alice, "POST", `/compass/api/roles/v2/${project}`, {
		grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal: { type: "USER", id: bob.id } } }],
	});
	expect(share.status).toBe(200);
	const dataset = await req(alice, "POST", "/fossantir/api/data/datasets", { name: `alice-ds-${crypto.randomUUID().slice(0, 6)}`, folderRid: project });
	expect(dataset.status).toBe(201);
	aliceDataset = (await dataset.json()).rid;
	const doc = await req(alice, "POST", "/fusion/api/documents/create/v3", { name: "alice sheet", parent: project });
	expect(doc.status).toBe(200);
	aliceDoc = await doc.json();
	const applied = await req(alice, "POST", `/fusion/api/ot/artifact/_apply/${aliceDoc}?baseRevisionId=0&clientId=a`, [
		{ type: "addRow_V2", sheetId: "sheet1", newRows: [R1], rowBefore: null, rowAfter: null },
		{ type: "addColumn_V3", sheetId: "sheet1", newColumns: [C1], columnBefore: null, columnAfter: null },
		{ type: "setCell_V3", sheetId: "sheet1", cells: { [R1]: { [C1]: { type: "literal", value: "ALICE-CELL", rawValue: "ALICE-CELL" } } } },
	]);
	expect(applied.status).toBe(200);
}, 240000);

afterAll(() => server?.stop());

test("furnace sql database history only lists outputs the caller can read", async () => {
	const publish = await req(alice, "POST", "/foundry-sql-server/api/publish", { outputRid: aliceDataset, sql: "select 'ALICE-MARKER' as secret_col" });
	expect(publish.status).toBe(200);
	const target = await publish.json();
	const history = await req(mallory, "GET", "/foundry-sql-server/api/database-history");
	expect(await history.text()).not.toContain("ALICE-MARKER");
	const own = await req(alice, "GET", "/foundry-sql-server/api/database-history");
	expect(await own.text()).toContain("ALICE-MARKER");
	const planted = await req(bob, "POST", "/foundry-sql-server/api/publish", { pad: pad(), outputRid: aliceDataset, sql: "select 'BOB-EVIL' as x" });
	expect(planted.status).toBe(403);
	const takeover = await req(bob, "PUT", "/foundry-sql-server/api/targets/default", { pad: pad(), outputRid: aliceDataset, branch: "master", targetId: target.targetId });
	expect(takeover.status).toBe(403);
	const payload = await req(alice, "GET", `/foundry-sql-server/api/targets/${aliceDataset}/${target.targetId}/build-payload`);
	expect(await payload.text()).not.toContain("BOB-EVIL");
});

test("a stored procedure spec cannot point at another function's rid", async () => {
	const victim = await req(alice, "POST", "/function-registry/api/functions/source", { displayName: "alice fn", source: "export default () => 1;", version: "1.0.0" });
	expect(victim.status).toBe(200);
	const functionRid = (await victim.json()).functionRid as string;
	const created = await req(mallory, "POST", "/foundry-sql-server/api/stored-procedures/create", { securityRid: "ri.compass.main.folder.mallory-own", name: "mine" });
	expect(created.status).toBe(200);
	const procedure = (await created.json()).storedProcedure.rid as string;
	const spec = await req(mallory, "POST", `/foundry-sql-server/api/stored-procedures/${procedure}/specs`, { version: "1.0.0", functionRid, query: "select 1" });
	expect(spec.status).toBe(200);
	const hijack = await req(mallory, "POST", `/foundry-sql-server/api/stored-procedures/${procedure}/publish-function-version`, { version: "9.9.9", query: "select 'MALLORY'" });
	if (hijack.ok) expect((await hijack.json()).functionRid).not.toBe(functionRid);
	expect(await (await req(alice, "POST", `/function-registry/api/functions/${functionRid}/versions`, {})).text()).not.toContain("9.9.9");
	expect((await req(mallory, "DELETE", `/foundry-sql-server/api/stored-procedures/${procedure}`)).status).toBe(204);
	const still = await req(alice, "POST", `/function-registry/api/functions/${functionRid}/versions`, {});
	expect(still.status).toBe(200);
	expect(await still.text()).toContain("1.0.0");
});
