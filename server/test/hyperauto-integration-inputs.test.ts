import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connections } from "../lib/store";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const directory = mkdtempSync(join(tmpdir(), "hyperauto-inputs-"));
const path = join(directory, "erp.sqlite");
const sourceRid = `ri.magritte..source.inputs-${crypto.randomUUID().slice(0, 8)}`;

beforeAll(async () => {
	await loadServices();
	const db = new Database(path);
	db.run("create table KNA1 (KUNNR text not null, NAME1 text)");
	db.run("insert into KNA1 values ('1', 'Acme')");
	db.run("create table VBAK (VBELN text not null, NETWR real)");
	db.run("insert into VBAK values ('10', 5)");
	db.close();
	connections.push({ rid: sourceRid, name: sourceRid, type: "sqlite", config: { path }, secretRef: null });
});

afterAll(() => {
	const index = connections.findIndex((connection) => connection.rid === sourceRid);
	if (index >= 0) connections.splice(index, 1);
	rmSync(directory, { recursive: true, force: true });
});

const configuration = (source: string, tables: string[], configurationOptions = {}) => ({
	type: "v1",
	v1: {
		sources: [{ type: "SAP_ERP", locator: { type: "sapSourceLocator", sapSourceLocator: { sourceRid: source, context: { type: "direct", direct: {} } } } }],
		inputTables: tables.map((tableName) => ({ included: true, inputTable: { type: "sourceInputTable", sourceInputTable: { tableName } } })),
		configurationOptions,
	},
});

type User = Awaited<ReturnType<typeof newUser>>;
const create = async (user: User, source: string, tables: string[]) => {
	const response = await call(user, "POST", "/hyperauto/api/integration", {
		name: `Inputs ${crypto.randomUUID().slice(0, 8)}`,
		parentFolderRid: "ri.compass.main.folder.root",
		configuration: configuration(source, tables),
	});
	expect(response.status).toBe(200);
	return `/hyperauto/api/integration/${(await response.json()).integration.rid}`;
};
const names = async (user: User, base: string) =>
	((await (await call(user, "GET", `${base}/possible-inputs`)).json()).possibleInputTables as { inputTable: { tableName: string } }[])
		.map(({ inputTable }) => inputTable.tableName)
		.sort();
const warnings = async (user: User, base: string) =>
	(await (await call(user, "GET", `${base}/warnings`)).json()).integrationWarnings.warnings;

test("possible inputs follow the integration's own source", async () => {
	const admin = await newUser("ha-inputs-admin", true);
	const live = await create(admin, sourceRid, ["KNA1"]);
	expect(await names(admin, live)).toEqual(["KNA1", "VBAK"]);
	const db = new Database(path);
	db.run("create table ZNEW (ID text)");
	db.close();
	expect(await names(admin, live)).toEqual(["KNA1", "VBAK", "ZNEW"]);
	const sample = await create(admin, "ri.magritte.main.source.sap-erp", ["KNA1"]);
	expect(await names(admin, sample)).toContain("BKPF");

	const outsider = await newUser("ha-inputs-outsider");
	expect((await call(outsider, "GET", `${live}/possible-inputs`)).status).toBe(404);
	expect(await names(outsider, await create(outsider, sourceRid, ["KNA1"]))).toEqual([]);
});

test("warnings report missing tables and link keys, and clear when the configuration changes", async () => {
	const admin = await newUser("ha-warnings-admin", true);
	const base = await create(admin, sourceRid, ["KNA1", "VBAK", "MARA"]);
	const found = await warnings(admin, base);
	expect(found).toHaveLength(2);
	expect(found).toContainEqual({ type: "inputMissingSchema", inputMissingSchema: { tableName: "MARA" } });
	expect(found.find((entry: { type: string }) => entry.type === "linkKeyReferencesColumnsNotInSchema").linkKeyReferencesColumnsNotInSchema).toMatchObject({
		affectedTableName: "VBAK",
		link: { leftTableName: "KNA1", rightTableName: "VBAK" },
	});

	expect((await call(admin, "POST", `${base}/proposal`, configuration(sourceRid, ["KNA1", "VBAK"], { generateForeignKeys: null }))).status).toBe(200);
	expect(await warnings(admin, base)).toEqual([]);

	const outsider = await newUser("ha-warnings-outsider");
	expect((await call(outsider, "GET", `${base}/warnings`)).status).toBe(404);
});
