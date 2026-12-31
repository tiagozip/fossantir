import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import { resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

registerExtraSeed();
await loadServices();
const datasetRid = "ri.foundry.main.dataset.orders";
schemas.splice(0, schemas.length, ...schemas.filter((schema) => schema.datasetRid !== datasetRid), { datasetRid, branchId: "master", fields: [{ name: "series_id", type: "STRING", nullable: false }, { name: "timestamp", type: "TIMESTAMP", nullable: false }, { name: "value", type: "DOUBLE", nullable: true }] });

const call = async (method: string, path: string) => {
	const url = new URL(`http://localhost/time-series-catalog/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, ...(method === "GET" ? {} : { body: "{}" }) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${url.pathname}`);
	return response;
};

test("legacy export migration creates and configures a dataset time series sync", async () => {
	const path = `/v1/migration/migrate/${datasetRid}`;
	const response = await call("POST", path);
	expect(response.status).toBe(200);
	const migrated = await response.json();
	expect(migrated.version).toBe(2);
	const sync = await (await call("GET", `/v3/syncs/${migrated.syncId}/latest`)).json();
	expect(sync.configuration.dataset.inputs.onDemand[0]).toEqual({ id: datasetRid, seriesIdColumn: "series_id", valueColumn: "value", timeColumn: { type: "timeType", timeType: { name: "timestamp" } } });
	expect(await kvGet("time-series-migration", datasetRid)).toEqual(migrated);
	const persisted = await kvGet<{ configuration: unknown }>("time-series-sync:versions", `${migrated.syncId}:${migrated.version}`);
	expect(persisted?.configuration).toEqual(sync.configuration);
	const repeated = await call("POST", path);
	expect(await repeated.json()).toEqual(migrated);
	expect(resources.filter((resource) => resource.rid === migrated.syncId && resource.type === "time-series-sync")).toHaveLength(1);
});

test("legacy exports with integer timestamps configure a separate millisecond sync", async () => {
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const stamp = new Date().toISOString();
	resources.push({ rid, name: "Counter readings", type: "dataset", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp });
	schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "seriesId", type: "STRING", nullable: false }, { name: "time", type: "LONG", nullable: false }, { name: "measurement", type: "DOUBLE", nullable: false }] });
	const response = await call("POST", `/v1/migration/migrate/${rid}`);
	expect(response.status).toBe(200);
	const migrated = await response.json();
	const original = await kvGet<{ syncId: string }>("time-series-migration", datasetRid);
	expect(migrated.syncId).not.toBe(original?.syncId);
	const sync = await (await call("GET", `/v3/syncs/${migrated.syncId}/latest`)).json();
	expect(sync.name).toBe("Counter readings");
	expect(sync.configuration.dataset.inputs.onDemand).toEqual([{ id: rid, seriesIdColumn: "seriesId", valueColumn: "measurement", timeColumn: { type: "longType", longType: { name: "time", timeUnit: "MILLISECONDS" } } }]);
});

test("concurrent migrations of one dataset share a single configured sync", async () => {
 const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const stamp = new Date().toISOString();
 resources.push({ rid, name: "Concurrent readings", type: "dataset", parent: null, createdBy: "test", createdAt: stamp, updatedAt: stamp });
 schemas.push({ datasetRid: rid, branchId: "master", fields: [{ name: "id", type: "STRING", nullable: false }, { name: "time", type: "TIMESTAMP", nullable: false }, { name: "value", type: "DOUBLE", nullable: false }] });
 const before = new Set(resources.filter(resource => resource.type === "time-series-sync").map(resource => resource.rid));
 const responses = await Promise.all(Array.from({ length: 4 }, () => call("POST", `/v1/migration/migrate/${rid}`)));
 expect(responses.map(response => response.status)).toEqual([200, 200, 200, 200]);
 const results = await Promise.all(responses.map(response => response.json()));
 for (const result of results) expect(result).toEqual(results[0]);
 expect(resources.filter(resource => resource.type === "time-series-sync" && !before.has(resource.rid)).map(resource => resource.rid)).toEqual([results[0].syncId]);
 expect(await kvGet("time-series-migration", rid)).toEqual(results[0]);
 const sync = await (await call("GET", `/v3/syncs/${results[0].syncId}/latest`)).json();
 expect(sync.configuration.dataset.inputs.onDemand[0].id).toBe(rid);
});

test("legacy export migration rejects missing datasets and datasets without time series columns", async () => {
	expect((await call("POST", "/v1/migration/migrate/ri.foundry.main.dataset.missing")).status).toBe(404);
	const plain = resources.find((resource) => resource.type === "dataset" && resource.rid !== datasetRid && !schemas.some((schema) => schema.datasetRid === resource.rid && schema.fields.some((field) => field.name === "value")));
	if (!plain) throw new Error("plain dataset missing");
	const rejected = await call("POST", `/v1/migration/migrate/${plain.rid}`);
	expect(rejected.status).toBe(400);
	expect(await kvGet("time-series-migration", plain.rid)).toBeUndefined();
});
