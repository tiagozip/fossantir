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
	server = await startServer("fossantir_r18_sec_svc_19_fusion", { FOSSANTIR_ENFORCE_AUTHZ: "1" });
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

test("a viewer cannot edit, snapshot or restore a fusion document", async () => {
	const doc = await req(bob, "GET", `/fusion/api/ot/artifact/_get/${aliceDoc}`);
	expect(doc.status).toBe(200);
	const revision = (await doc.json()).revisionId as number;
	const doubleEncoded = aliceDoc.replaceAll(".", "%252e");
	const sneaky = await req(mallory, "GET", `/fusion/api/ot/artifact/_get/${doubleEncoded}`);
	expect(sneaky.status).toBe(403);
	expect(await sneaky.text()).not.toContain("ALICE-CELL");
	const edit = await req(bob, "POST", `/fusion/api/ot/artifact/_apply/${aliceDoc}?baseRevisionId=${revision}&clientId=b`, [{ type: "addSheet_V2", sheetId: "evil" }]);
	expect(edit.status).toBe(403);
	expect((await req(bob, "POST", `/fusion/api/ot/artifact/_create_commit_checked/${aliceDoc}`, { description: "x" })).status).toBe(403);
	expect((await req(bob, "POST", `/fusion/api/ot/artifact/_restore/${aliceDoc}`, { revision: 0 })).status).toBe(403);
	const after = await (await req(alice, "GET", `/fusion/api/ot/artifact/_get/${aliceDoc}`)).text();
	expect(after).not.toContain("evil");
});

test("a viewer cannot plant a fusion document inside someone else's project", async () => {
	for (const [path, body] of [
		["/fusion/api/documents/create/v3", { name: "planted", parent: project }],
		["/fusion/api/documents/create-autosaved/v2", { name: "planted", parent: project }],
		["/fusion/api/documents", { name: "planted", parent: project }],
		[`/fusion/api/excel/anything?parent=${project}&filename=planted.xlsx`, undefined],
	] as const) {
		const response = await req(bob, "POST", path, body);
		expect(`${path} ${response.status}`).toBe(`${path} 403`);
	}
});

test("padding a request with rids does not skip the fusion document checks", async () => {
	const poll = await req(mallory, "POST", "/fusion/api/longpoll/v0/_poll", [...pad().map((artifactId) => ({ id: artifactId, artifactId, revisionId: 0 })), { id: "x", artifactId: aliceDoc, revisionId: -1 }]);
	expect(await poll.text()).not.toContain("ALICE-CELL");
	const hidden = await req(admin, "POST", "/fusion/api/documents/create/v3", { name: "admin only doc" });
	const adminDoc = await hidden.json();
	const named = await req(mallory, "POST", "/fusion/api/get-document-by-rid", { pad: pad(), rid: aliceDoc });
	expect(named.status).toBe(403);
	expect(adminDoc).toBeTruthy();
	const sync = await req(mallory, "POST", "/fusion/api/syncs/start", { pad: pad(), datasets: [{ datasetRid: aliceDataset, branchId: "master" }] });
	expect(sync.status).toBe(403);
	expect((await req(mallory, "DELETE", `/fusion/api/syncs/stop/dataset/${aliceDataset}/branch/master`)).status).toBe(403);
	expect(await (await req(alice, "GET", "/fusion/api/syncs")).text()).toContain(aliceDataset);
	expect((await req(mallory, "DELETE", `/fusion/api/syncs/trigger-sync/dataset/${aliceDataset}/branch/master`)).status).toBe(403);
	const stale = await req(mallory, "POST", "/fusion/api/search-sources/stale-sources", { pad: pad(), sources: { s: { type: "foundry", foundry: { datasetRid: aliceDataset, branchId: "master", transactionRid: "ri.foundry-catalog.main.transaction.old" } } } });
	expect(await stale.text()).not.toContain(aliceDataset);
});

const lookup = (name: string, column: string) => ({
	type: "expression",
	expression: {
		type: "FUNCTION_EXPRESSION_V2",
		namespace: "com.palantir.fusion.plugin.core.namespace",
		identifier: "lookup-array",
		arguments: [{ type: "STRING_LITERAL", value: name }, { type: "STRING_LITERAL", value: column }],
	},
});

const socketMessages = (cookie: string, rid: string, send: (socket: WebSocket) => void, done: (messages: string[]) => boolean) =>
	new Promise<string[]>((resolve, reject) => {
		const messages: string[] = [];
		const socket = new WebSocket(`${origin.replace("http", "ws")}/fusion/ws/${rid}`, { headers: { cookie, origin } } as never);
		const timer = setTimeout(() => {
			socket.close();
			resolve(messages);
		}, 8000);
		socket.onopen = () => send(socket);
		socket.onmessage = (event) => {
			messages.push(String(event.data));
			if (!done(messages)) return;
			clearTimeout(timer);
			socket.close();
			resolve(messages);
		};
		socket.onerror = () => {
			clearTimeout(timer);
			reject(new Error("socket error"));
		};
	});

test("a fusion lookup formula reads datasets as the signed-in user, not as an administrator", async () => {
	const name = `payroll-${crypto.randomUUID().slice(0, 6)}`;
	const made = await req(admin, "POST", "/fossantir/api/data/datasets", { name });
	expect(made.status).toBe(201);
	const rid = (await made.json()).rid as string;
	expect((await req(admin, "POST", `/fossantir/api/data/datasets/${rid}/rows`, [{ person: "root", salary: "hunter2" }])).status).toBe(200);
	expect((await req(bob, "GET", `/fossantir/api/data/datasets/${rid}`)).status).toBeGreaterThanOrEqual(403);
	const created = await req(bob, "POST", "/fusion/api/documents/create/v3", { name: "bob scratch" });
	const doc = (await created.json()) as string;
	const applied = await req(bob, "POST", `/fusion/api/ot/artifact/_apply/${doc}?baseRevisionId=0&clientId=b`, [
		{ type: "addRow_V2", sheetId: "sheet1", newRows: [R1], rowBefore: null, rowAfter: null },
		{ type: "addColumn_V3", sheetId: "sheet1", newColumns: [C1], columnBefore: null, columnAfter: null },
		{ type: "setCell_V3", sheetId: "sheet1", cells: { [R1]: { [C1]: lookup(name, "salary") } } },
	]);
	expect(applied.status).toBe(200);
	const messages = await socketMessages(
		bob.cookie,
		doc,
		(socket) =>
			socket.send(JSON.stringify({ type: "getResult", getResult: { rows: [R1], cols: [C1], viewportVersions: [{ versions: { sheet1: { 0: { 0: 1 } } } }], otherVersions: [] } })),
		(all) => all.some((m) => JSON.parse(m).setResult?.results?.length),
	);
	expect(messages.some((m) => JSON.parse(m).setResult?.results?.length)).toBe(true);
	expect(messages.join("\n")).not.toContain("hunter2");
});

test("a viewer cannot rename a fusion document over the socket", async () => {
	const messages = await socketMessages(
		bob.cookie,
		aliceDoc,
		(socket) => socket.send(JSON.stringify({ type: "setName", setName: { name: "pwned" } })),
		() => false,
	);
	expect(messages.length).toBeGreaterThan(0);
	const view = await (await req(alice, "GET", `/fusion/api/documents/${aliceDoc}`)).json();
	expect(view.name).toBe("alice sheet");
});

test("a padded query cannot plant a converted workbook in someone else's project", async () => {
	const padding = Array.from({ length: 520 }, (_, i) => `p${i}=ri.a.b.c.${i}`).join("&");
	const response = await fetch(`${origin}/fusion-file-conversion/api/excel/trigger-import?filename=planted.csv&${padding}&parent=${project}`, {
		method: "POST",
		headers: { origin, cookie: mallory.cookie, "content-type": "application/octet-stream" },
		body: "a,b\n1,2\n",
	});
	expect(response.status).toBe(403);
});
