import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { files, resources, schemas, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

const datasetRid = "ri.foundry.main.dataset.table-operations";
const tableRid = "ri.phonograph2-objects.main.table.table-operations";
const folderRid = "ri.compass.main.folder.table-operations";
const call = async (base: string, method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost${base}${path}`);
 const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
 if (!response) throw Error(`unhandled ${path}`);
 return response;
};
const ph = (method: string, path: string, payload?: unknown) => call("/phonograph2/api", method, path, payload);
const mo = (path: string, payload: unknown) => call("/monocle/api", "POST", path, payload);

beforeAll(async () => {
 await loadServices();
 const now = new Date().toISOString();
 resources.push({ rid: folderRid, name: "Tables folder", type: "compass-folder", parent: null, createdBy: "test", createdAt: now, updatedAt: now });
 resources.push({ rid: datasetRid, name: "table-operations", type: "dataset", parent: folderRid, createdBy: "test", createdAt: now, updatedAt: now });
 schemas.push({ datasetRid, branchId: "master", fields: [{ name: "id", type: "STRING" }] });
 transactions.push({ rid: "ri.foundry.main.transaction.table-operations", datasetRid, branchId: "master", status: "COMMITTED", type: "SNAPSHOT", startedAt: now, closedAt: now });
});

test("table metadata reads the dataset, folder and committed branch", async () => {
 expect(await (await mo("/table/resources", { folderRid })).json()).toHaveProperty("rids", [datasetRid]);
 expect(await (await mo("/table/code-status", { rids: [datasetRid], branch: "master" })).json()).toHaveProperty("status", expect.objectContaining({ [datasetRid]: "UNAVAILABLE" }));
 const metadata = await (await mo("/table/metadata-status", { metadataRequest: { tableIds: [datasetRid], branch: "master" } })).json();
 expect(metadata[datasetRid].isOnBranch).toBe(true);
});

test("registry registration, mutation and deletion persist across reads", async () => {
 expect((await ph("POST", "/registry/datasets/missing/branches/master", {})).status).toBe(404);
 expect((await ph("POST", "/registry/datasets/missing/branches/master/register", {})).status).toBe(404);
 expect((await ph("POST", "/registry/tables/missing", {})).status).toBe(404);
 expect((await ph("POST", "/registry/tables/missing/deindex", {})).status).toBe(404);
 expect((await ph("POST", "/registry/tables/missing/writebackDataset", "missing")).status).toBe(404);
 expect((await ph("DELETE", "/registry/tables/missing")).status).toBe(404);
 const path = `/registry/datasets/${datasetRid}/branches/master`;
 expect((await ph("POST", path, { primaryKeys: ["id"] })).status).toBe(200);
 expect(await (await ph("GET", path)).json()).toBe(tableRid);
 expect(await (await ph("POST", `${path}/register`, { indexedColumns: ["id"] })).json()).toHaveProperty("indexedColumns", ["id"]);
 const registrationKey = `${datasetRid}/master`;
 expect((await kvGet<Record<string, unknown>>("phonograph2", "registrations"))?.[registrationKey]).toMatchObject({ tableRid, datasetRid, branchId: "master", primaryKeys: ["id"], indexedColumns: ["id"] });
 expect(await (await ph("POST", "/registry/bulk/datasets", [{ datasetRid, branchId: "master" }])).json()).toContainEqual({ datasetRid, branchId: "master", tableRid });
 expect((await (await ph("POST", "/registry/bulk/tables/stalenessMetadata", [tableRid])).json()).tableStalenessMetadatas[tableRid].baseVersion).toBe(1);
 expect((await (await ph("POST", "/registry/bulk/tables/usageMetadata", [tableRid])).json())[tableRid].tableRid).toBe(tableRid);
 expect(await (await ph("GET", `/registry/tables/${tableRid}/metadata`)).json()).toHaveProperty("indexedColumns", ["id"]);
 expect(await (await ph("GET", `/registry/tables/${tableRid}/targetIndexMetadata`)).json()).toHaveProperty("baseVersion", 1);
 expect(await (await ph("POST", `/registry/tables/${tableRid}`, { primaryKeys: ["new"] })).json()).toHaveProperty("primaryKeys", ["new"]);
 expect(await (await ph("POST", `/registry/tables/${tableRid}/writebackDataset`, "writeback")).json()).toHaveProperty("writebackDataset.datasetRid", "writeback");
 expect(await (await ph("GET", `/registry/datasets/${datasetRid}/writebackDataset`)).json()).toHaveProperty("datasetRid", "writeback");
 expect(await (await ph("POST", `/registry/tables/${tableRid}/deindex`, { reason: "manual" })).json()).toHaveProperty("deindexed", true);
 expect((await kvGet<Record<string, unknown>>("phonograph2", "registrations"))?.[registrationKey]).toMatchObject({ primaryKeys: ["new"], indexedColumns: ["id"], deindexed: true, writebackDataset: { datasetRid: "writeback" } });
 expect((await ph("DELETE", `/registry/tables/${tableRid}`)).status).toBe(204);
 expect(await kvGet("phonograph2", "registrations")).toEqual({});
 expect(await (await ph("GET", `/registry/datasets/${datasetRid}/writebackDataset`)).json()).toBeNull();
});

test("registry preserves identity and normalizes editor writeback settings", async () => {
 const path = `/registry/datasets/${datasetRid}/branches/feature%2Fjoin/register`;
 const registered = await (await ph("POST", path, { writebackDatasetRid: "ri.foundry.main.dataset.writeback" })).json();
 expect(registered.branchId).toBe("feature/join");
 expect(registered.writebackDataset).toEqual({ datasetRid: "ri.foundry.main.dataset.writeback" });
 const updated = await (await ph("POST", `/registry/tables/${tableRid}`, { tableRid: "wrong", datasetRid: "wrong", branchId: "wrong", writebackDatasetRid: null })).json();
 expect(updated).toMatchObject({ tableRid, datasetRid, branchId: "feature/join", writebackDataset: null });
 expect((await kvGet<Record<string, unknown>>("phonograph2", "registrations"))?.[`${datasetRid}/feature/join`]).toMatchObject({ tableRid, writebackDataset: null });
 expect((await ph("DELETE", `/registry/tables/${tableRid}`)).status).toBe(204);
});

test("reindex jobs are stored and searchable by table", async () => {
 const path = `/reindexJob/tables/${tableRid}`;
 expect((await ph("POST", path)).status).toBe(200);
 expect(await (await ph("GET", path)).json()).toHaveProperty("mostRecentJob.status", "SUCCEEDED");
 expect(await (await ph("POST", `/reindexJob/tables/${tableRid}/manage`, { enableSchedule: false })).json()).toMatchObject({ enableSchedule: false, reindexJobsAreTriggeredAutomatically: false });
 expect((await (await ph("POST", "/reindexJob/bulk/tables", [tableRid])).json())[tableRid].enableSchedule).toBe(false);
 expect(await (await ph("POST", `/reindexJob/tables/${tableRid}/manage`, { enableSchedule: true })).json()).toMatchObject({ enableSchedule: true, reindexJobsAreTriggeredAutomatically: true });
 expect((await (await ph("GET", path)).json()).reindexJobsAreTriggeredAutomatically).toBe(true);
 expect((await kvGet<Record<string, { enableSchedule: boolean }>>("phonograph2", "reindex-jobs"))?.[tableRid].enableSchedule).toBe(true);
 expect((await (await ph("POST", "/reindexJob/bulk/manage/tables", { tableRids: [tableRid] })).json()).reindexJobManagementInformationByTableRid[tableRid].canManage).toBe(true);
 expect((await ph("DELETE", path)).status).toBe(204);
 expect(await (await ph("GET", path)).json()).toHaveProperty("mostRecentJob.status", "ABORTED");
});

test("table search evaluates join table filters and paginates rows", async () => {
 files.push({ datasetRid, transactionRid: "ri.foundry.main.transaction.table-operations", path: "join.csv", sizeBytes: 33, content: "source,target\na,x\na,y\nb,x\n" });
 const request = { tableRids: [tableRid], filter: { type: "and", and: [{ type: "terms", terms: { field: "source", terms: ["a"] } }, { type: "terms", terms: { field: "target", terms: ["x", "y"] } }] }, aggregations: {}, expectedTableSchemaVersions: {} };
 const first = await (await ph("POST", "/search/tables?pageSize=1", request)).json();
 expect(first.totalResults).toBe(2);
 expect(first.hits[0].row.primaryKey).toEqual({ source: "a", target: "x" });
 const second = await (await ph("POST", `/search/tables?pageSize=1&pagingToken=${first.pagingToken}`, request)).json();
 expect(second.hits[0].row.primaryKey).toEqual({ source: "a", target: "y" });
 expect(second.pagingToken).toBeNull();
 expect((await (await ph("POST", "/search/tables", { ...request, tableRids: ["missing"] })).json()).hits).toEqual([]);
 expect((await ph("POST", "/search/tables", { ...request, filter: { type: "unknown" } })).status).toBe(400);
});

test("table search filters matching datasets", async () => {
 const found = await (await ph("POST", "/search/tables", { query: "table-operations" })).json();
 expect(found.results.some((item: { tableRid: string }) => item.tableRid === tableRid)).toBe(true);
 expect(found.totalResults).toBe(1);
 expect((await (await ph("POST", "/search/tables", { query: datasetRid.toUpperCase() })).json()).results.map((item: { tableRid: string }) => item.tableRid)).toEqual([tableRid]);
 expect((await (await ph("POST", "/search/tables", { query: tableRid })).json()).results[0]).toMatchObject({ tableRid, datasetRid, metadata: { datasetRid } });
 expect((await (await ph("POST", "/search/tables?pageSize=1&pagingToken=1", { query: tableRid })).json()).results).toEqual([]);
 const page = await (await ph("POST", "/search/tables?pageSize=1", {})).json();
 expect(page.results).toHaveLength(1);
 expect(page.pagingToken).toBe("1");
 const next = await (await ph("POST", `/search/tables?pageSize=1&pagingToken=${page.pagingToken}`, {})).json();
 expect(next.results).toHaveLength(1);
 expect(next.results[0].tableRid).not.toBe(page.results[0].tableRid);
 const absent = await (await ph("POST", "/search/tables", { query: "definitely-not-table-operations" })).json();
 expect(absent.results).toEqual([]);
});
