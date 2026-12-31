import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countRecords, pageRecords, queryRecords } from "../lib/dataset-records";
import {
	connections,
	datasetSources,
	objectTypeDefs,
	type Resource,
	resources,
	schemas,
} from "../lib/store";
import type { Ctx, Service } from "../router";
import funnel, { settleIndexing } from "../services/objects-data-funnel";
import { writebackDatasets } from "../services/objects-writeback";

const total = 12_005;
const id = `virtual_${crypto.randomUUID().slice(0, 8)}`;
const datasetRid = `ri.foundry.main.dataset.${id}`;
const typeRid = `ri.ontology.main.object-type.${id}`;
const dir = mkdtempSync(join(tmpdir(), "fossantir-virtual-"));
const path = join(dir, "items.sqlite");

const db = new Database(path);
db.exec(`
	CREATE TABLE items (item_id INTEGER, label TEXT);
	WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${total})
	INSERT INTO items SELECT i, 'item ' || (i % 7) FROM n;
`);
db.close();

const ts = "2026-01-01T00:00:00.000Z";
const fields = [
	{ name: "item_id", type: "INTEGER", nullable: false },
	{ name: "label", type: "STRING", nullable: false },
];
resources.push({
	rid: datasetRid,
	name: id,
	type: "dataset",
	parent: null,
	createdBy: "test",
	createdAt: ts,
	updatedAt: ts,
} as Resource);
schemas.push({ datasetRid, branchId: "master", fields });
const connectionRid = `ri.magritte..source.${id}`;
connections.push({
	rid: connectionRid,
	name: id,
	type: "sqlite",
	config: { path },
	secretRef: null,
});
datasetSources.push({ datasetRid, connectionRid, tableRef: "items", query: null });
objectTypeDefs.push({
	id,
	rid: typeRid,
	datasetRid,
	primaryKey: "item_id",
	titleProperty: null,
	displayName: id,
	pluralDisplayName: id,
	properties: fields,
});

const call = async (service: Service, method: string, url: string, body: unknown) => {
	const parsed = new URL(`http://localhost${url}`);
	const response = await service.handle({
		path: parsed.pathname,
		url: parsed,
		method,
		req: new Request(parsed, { method }),
		body: async () => body,
	} satisfies Ctx);
	return { status: response?.status, data: (await response?.json()) as any };
};

test("queryRecords pushes equality, order and paging past the first 10,000 rows", async () => {
	const found = await queryRecords(datasetRid, {
		where: { item_id: "12001" },
		offset: 0,
		size: 5,
	});
	expect(found.total).toBe(1);
	expect(found.rows[0]).toEqual({ item_id: "12001", label: "item 3" });
	const last = await queryRecords(datasetRid, {
		where: {},
		offset: 0,
		size: 2,
		orderBy: "item_id",
		desc: true,
	});
	expect(last.total).toBe(total);
	expect(last.rows.map((row) => row.item_id)).toEqual(["12005", "12004"]);
});

test("a writeback snapshot of a virtual type is a live view over every row", async () => {
	const created = await call(writebackDatasets, "POST", "/objects-writeback/api/writeback/datasets", {
		objectType: typeRid,
		outputConfiguration: { type: "dataset", dataset: { name: `${id}-writeback` } },
	});
	expect(created.status).toBe(200);
	const wbRid = created.data.rid as string;
	const source = datasetSources.find((item) => item.datasetRid === wbRid);
	expect(source?.connectionRid).toBe(connectionRid);
	expect(await countRecords(wbRid)).toBe(total);
	const columns = schemas.find((item) => item.datasetRid === wbRid)?.fields.map((field) => field.name) ?? [];
	const rows = await pageRecords(wbRid, { offset: 12_000, size: 1, key: columns[0] });
	expect(Object.values(rows[0] ?? {})).toEqual(["12001", "item 3"]);
});

test("the data funnel indexes a virtual type by count without loading rows", async () => {
	const reindex = await call(funnel, "POST", "/objects-data-funnel/api/indexing/reindex", {
		objectTypes: [{ rid: typeRid }],
	});
	expect(reindex.status).toBe(200);
	await settleIndexing();
	const status = await call(funnel, "POST", "/objects-data-funnel/api/status/object-type", {
		objectTypes: [{ rid: typeRid }],
	});
	expect(status.data.statuses[0].state).toBe("ACTIVE");
	expect(status.data.statuses[0].objectsIndexed).toBe(total);
	rmSync(dir, { recursive: true, force: true });
});
