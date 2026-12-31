import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connections, resources, transactions } from "../lib/store";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const directory = mkdtempSync(join(tmpdir(), "sec21-hyperauto-"));
const sourceRid = `ri.magritte..source.sec21-${crypto.randomUUID().slice(0, 8)}`;

beforeAll(async () => {
	await loadServices();
	const path = join(directory, "erp.sqlite");
	const db = new Database(path);
	db.run("create table KNA1 (KUNNR text not null, NAME1 text)");
	db.run("insert into KNA1 values ('1', 'admin-only-customer')");
	db.close();
	connections.push({ rid: sourceRid, name: sourceRid, type: "sqlite", config: { path }, secretRef: null });
});

afterAll(() => {
	rmSync(directory, { recursive: true, force: true });
});

const integration = (name: string) => ({
	name,
	parentFolderRid: "ri.compass.main.folder.root",
	configuration: {
		type: "v1",
		v1: {
			sources: [{ type: "SAP_ERP", locator: { type: "sapSourceLocator", sapSourceLocator: { sourceRid, context: { type: "direct", direct: {} } } } }],
			inputTables: [{ included: true, inputTable: { tableName: "KNA1" } }],
		},
	},
});

const dump = async (rid: string) => JSON.stringify((await execute(limit(scan(rid), 100))).rows);

test("an ordinary user cannot pull tables from an admin-managed connection through hyperauto", async () => {
	const mallory = await newUser("sec21-ha-mallory");
	const response = await call(mallory, "POST", "/hyperauto/api/integration", integration("Mallory ERP"));
	expect(response.status).toBe(200);
	const created = (await response.json()).integration;
	const ingested = Object.values(created.ingest ?? {}) as Array<{ source: string; inputRid: string }>;
	expect(ingested.length).toBe(1);
	expect(ingested[0].source).toBe("sample");
	expect(await dump(ingested[0].inputRid)).not.toContain("admin-only-customer");

	const explored = await call(mallory, "POST", "/hyperauto/api/source/explore", {
		sourceLocator: { type: "sapSourceLocator", sapSourceLocator: { sourceRid } },
		query: { search: "KNA1" },
	});
	expect(JSON.stringify(await explored.json())).not.toContain("KNA1");
	const possible = await call(mallory, "POST", "/hyperauto/api/integration/possible-inputs", {
		sources: [{ type: "SAP_ERP", locator: { sapSourceLocator: { sourceRid } } }],
	});
	expect(JSON.stringify(await possible.json())).not.toContain("KNA1");
});

test("an admin still ingests live rows from the connection", async () => {
	const admin = await newUser("sec21-ha-admin", true);
	const response = await call(admin, "POST", "/hyperauto/api/integration", integration("Admin ERP"));
	expect(response.status).toBe(200);
	const created = (await response.json()).integration;
	const ingested = Object.values(created.ingest ?? {}) as Array<{ source: string; inputRid: string }>;
	expect(ingested[0].source).toBe("live");
	expect(await dump(ingested[0].inputRid)).toContain("admin-only-customer");
	const explored = await call(admin, "POST", "/hyperauto/api/source/explore", {
		sourceLocator: { type: "sapSourceLocator", sapSourceLocator: { sourceRid } },
		query: { search: "KNA1" },
	});
	expect(JSON.stringify(await explored.json())).toContain("KNA1");
});

test("integrations belong to their creator", async () => {
	const author = await newUser("sec21-ha-author");
	const intruder = await newUser("sec21-ha-intruder");
	const created = (await (await call(author, "POST", "/hyperauto/api/integration", integration("Author ERP"))).json()).integration;
	const rid = created.rid;

	const listed = async (user: typeof author) =>
		((await (await call(user, "GET", "/hyperauto/api/integrations")).json()).integrations as Array<{ rid: string }>).map((entry) => entry.rid);
	expect(await listed(author)).toContain(rid);
	expect(await listed(intruder)).not.toContain(rid);

	expect((await call(intruder, "GET", `/hyperauto/api/integration/${rid}`)).status).toBe(404);
	expect((await call(intruder, "POST", `/hyperauto/api/integration/${rid}/ingest`, {})).status).toBe(404);
	expect((await call(intruder, "DELETE", `/hyperauto/api/integration/${rid}`)).status).toBe(404);

	expect((await call(author, "GET", `/hyperauto/api/integration/${rid}`)).status).toBe(200);
	expect((await call(author, "DELETE", `/hyperauto/api/integration/${rid}`)).status).toBe(200);
});

test("an integration with a colliding name cannot take over another user's datasets", async () => {
	const victim = await newUser("sec21-ha-victim");
	const attacker = await newUser("sec21-ha-attacker");
	const name = `Shared Name ${crypto.randomUUID().slice(0, 8)}`;
	const first = (await (await call(victim, "POST", "/hyperauto/api/integration", integration(name))).json()).integration;
	const victimInput = (Object.values(first.ingest ?? {}) as Array<{ inputRid: string; outputRid: string }>)[0];
	const before = resources.find((resource) => resource.rid === victimInput.inputRid);
	expect(before).toBeDefined();
	const parent = before?.parent;
	const commits = transactions.filter((txn) => txn.datasetRid === victimInput.inputRid).length;

	const second = (await (await call(attacker, "POST", "/hyperauto/api/integration", integration(name))).json()).integration;
	const attackerInputs = (Object.values(second.ingest ?? {}) as Array<{ inputRid: string }>).map((entry) => entry.inputRid);
	expect(attackerInputs).not.toContain(victimInput.inputRid);
	expect(resources.find((resource) => resource.rid === victimInput.inputRid)?.parent).toBe(parent);
	expect(transactions.filter((txn) => txn.datasetRid === victimInput.inputRid).length).toBe(commits);
});

test("creating an integration does not move the shared sample source into the caller's folder", async () => {
	const sample = "ri.magritte.main.source.sap-erp";
	const before = resources.find((resource) => resource.rid === sample);
	expect(before).toBeDefined();
	const parent = before?.parent;
	const name = before?.name;
	const user = await newUser("sec21-ha-mover");
	const folder = `ri.compass.main.folder.sec21-ha-mover-${crypto.randomUUID().slice(0, 8)}`;
	const stamp = new Date().toISOString();
	resources.push({ rid: folder, name: "mover", type: "compass-folder", parent: "ri.compass.main.folder.root", createdBy: user.id, createdAt: stamp, updatedAt: stamp });
	const body = {
		name: "Mover",
		parentFolderRid: folder,
		configuration: { type: "v1", v1: { inputTables: [{ included: true, inputTable: { tableName: "KNA1" } }] } },
	};
	const response = await call(user, "POST", "/hyperauto/api/integration", body);
	expect(response.status).toBe(200);
	const after = resources.find((resource) => resource.rid === sample);
	expect(after?.parent).toBe(parent);
	expect(after?.name).toBe(name);
});
