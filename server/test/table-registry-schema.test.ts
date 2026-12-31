import { beforeAll, expect, test } from "bun:test";
import { resources, schemas, transactions } from "../lib/store";
import { loadServices } from "../router";
import { admin, sendAs } from "./_as-user";

const name = `registry-schema-${crypto.randomUUID().slice(0, 8)}`;
const datasetRid = `ri.foundry.main.dataset.${name}`;
const tableRid = `ri.phonograph2-objects.main.table.${name}`;
const api = "/phonograph2/api";
const commit = () => {
	const now = new Date().toISOString();
	transactions.push({ rid: `ri.foundry.main.transaction.${crypto.randomUUID()}`, datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
};

beforeAll(async () => {
	await loadServices();
	const now = new Date().toISOString();
	resources.push({ rid: datasetRid, name, type: "dataset", parent: null, createdBy: admin.id, createdAt: now, updatedAt: now });
	schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING" }, { name: "seats", type: "LONG" }] });
	commit();
});

test("table metadata exposes the indexed schema and follows registration and commits", async () => {
	const bulk = async () => (await sendAs(admin, "POST", `${api}/registry/bulk/tables/metadata`, [tableRid])).data[tableRid];
	const before = (await bulk()).targetIndexMetadata.versionedTableSchema.tableSchema;
	expect(before.primaryKeys).toEqual(["id"]);
	expect(before.columns.seats).toMatchObject({ foundryFieldSchema: { name: "seats" }, propertyMapping: { type: "long" } });
	const columnOverrides = { seats: { foundryColumnName: "seats", propertyMapping: { type: "long", index: "no" } } };
	await sendAs(admin, "POST", `${api}/registry/datasets/${datasetRid}/branches/master`, {});
	await sendAs(admin, "POST", `${api}/registry/tables/${tableRid}`, { primaryKeys: ["seats"], columnOverrides, writebackDatasetRid: null });
	commit();
	const after = await bulk();
	expect(after.targetIndexMetadata.baseVersion).toBe(2);
	expect(after.targetIndexMetadata.versionedTableSchema.tableSchema.primaryKeys).toEqual(["seats"]);
	expect(after.targetIndexMetadata.versionedTableSchema.tableSchema.columns.seats.propertyMapping.index).toBe("no");
	expect((await sendAs(admin, "GET", `${api}/registry/tables/${tableRid}/metadata`)).data).toEqual(after);
	expect((await sendAs(admin, "GET", `${api}/registry/tables/${tableRid}/targetIndexMetadata`)).data).toEqual(after.targetIndexMetadata);
});

test("table usage reports when the table was last read", async () => {
	const usage = async () => (await sendAs(admin, "POST", `${api}/registry/bulk/tables/usageMetadata`, [tableRid])).data[tableRid];
	const indexed = Date.parse((await usage()).lastRead);
	expect(indexed).toBeGreaterThan(0);
	await Bun.sleep(5);
	const started = Date.now();
	expect(indexed).toBeLessThan(started);
	await sendAs(admin, "POST", `${api}/search/tables`, { tableRids: [tableRid] });
	expect(Date.parse((await usage()).lastRead)).toBeGreaterThanOrEqual(started);
});
