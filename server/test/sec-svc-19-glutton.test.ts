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
	server = await startServer("fossantir_r18_sec_svc_19_glutton", { FOSSANTIR_ENFORCE_AUTHZ: "1" });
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

test("glutton imports belong to the namespace they were created in", async () => {
	const enabled = await req(alice, "PUT", "/ai-fde/api/glutton-import/enable", { foundryNamespaceRid: project, gothamNamespaceRid: "ri.gotham.main.namespace.s19" });
	expect(enabled.status).toBe(200);
	const record = await enabled.json();
	const rid = record.importRid as string;
	expect((await req(mallory, "GET", `/ai-fde/api/glutton-import/${rid}`)).status).toBe(403);
	expect((await req(bob, "GET", `/ai-fde/api/glutton-import/${rid}`)).status).toBe(200);
	expect((await req(bob, "PUT", "/ai-fde/api/glutton-import/update-config", { importRid: rid, config: { objectLimit: 1 } })).status).toBe(403);
	expect((await req(bob, "PUT", `/ai-fde/api/glutton-import/${rid}/pause`)).status).toBe(403);
	expect((await req(bob, "DELETE", `/ai-fde/api/glutton-import/${rid}`)).status).toBe(403);
	const planted = await req(bob, "PUT", "/ai-fde/api/glutton-import/enable", { pad: pad(), foundryNamespaceRid: project, gothamNamespaceRid: "ri.gotham.main.namespace.s19" });
	expect(planted.status).toBe(403);
	const listed = await req(mallory, "GET", `/ai-fde/api/glutton-import/ri.gotham.main.namespace.s19/all`);
	expect(await listed.text()).not.toContain(rid);
	const still = await req(alice, "GET", `/ai-fde/api/glutton-import/${rid}`);
	expect(still.status).toBe(200);
	expect((await still.json()).state).toBe("ENABLED");
});

test("function back-compat by parent honours the parent project's permissions", async () => {
	const made = await req(alice, "POST", "/function-registry/api/functions", { displayName: "alice fn", parentCompassRid: project, externalId: "ALICE-EXTERNAL-ID" });
	expect(made.status).toBe(200);
	const check = await req(mallory, "POST", "/function-registry/api/back-compat/package/check-by-parent", { pad: pad(), parentCompassRid: project, candidateFunctions: [] });
	expect(await check.text()).not.toContain("ALICE-EXTERNAL-ID");
});
