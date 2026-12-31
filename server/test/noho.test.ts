import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import soho from "../services/soho-service";


const dataset = `ri.foundry.main.dataset.noho-${crypto.randomUUID()}`;

const call = async (path: string, method = "GET", body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await soho.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body });
	if (!response) throw new Error(path);
	expect(response.status).toBe(200);
	return response.json();
};

const commitTransaction = (rid: string, txn: string) => pg`insert into transactions (rid, dataset_rid, branch_id, status, type, started_at, closed_at) values (${txn}, ${rid}, 'master', 'COMMITTED', 'APPEND', now(), now())`;

test("Noho projections persist across modern, deprecated, batch and high level routes", async () => {
	const high = await call(`/soho-service/api/noho/${dataset}/projections/highLevel`, "POST", { projectionDefinition: { type: { type: "optimizedForFilter", optimizedForFilter: { lookupColumns: ["sku"], requireRangeSearch: false } }, includedColumns: { type: "all", all: {} } }, referenceBranch: "master" });
	expect(high.projectionDatasetRid).toContain(high.projectionId);
	expect(high.definition.sortedSoho.sort.columns).toEqual(["sku"]);
	const id = high.projectionId;
	expect((await call(`/soho-service/api/noho/${dataset}/projections3`)).projections[0].projection.projectionDefinition).toEqual(high.projectionDefinition);
	expect((await call(`/soho-service/api/noho/${dataset}/projections2`)).projections).toHaveLength(1);
	expect((await call(`/soho-service/api/noho/${dataset}/projections`)).projections).toHaveLength(1);
	expect((await call(`/soho-service/api/noho/${dataset}/projections3/${id}`)).projectionId).toBe(id);
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${id}`)).projectionId).toBe(id);
	expect((await call(`/soho-service/api/noho/projections/batch-get`, "POST", { datasetRids: [dataset, "absent"] })).projectionsByDataset[dataset].projections[0].projectionId).toBe(id);
	const created = await call(`/soho-service/api/noho/${dataset}/projections3`, "POST", { projectionId: "second", projectionDatasetRid: "output2" });
	expect(created.projectionDatasetRid).toBe("output2");
	const legacy = await call(`/soho-service/api/noho/${dataset}/projections`, "POST", { projectionId: "legacy", projectionDatasetRid: "output3" });
	expect(legacy.projectionId).toBe("legacy");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/update`, "PUT", { projectionId: id, description: "updated" })).description).toBe("updated");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${id}/updateProjectionDatasetRid`, "PUT", { projectionDatasetRid: "output4" })).projectionDatasetRid).toBe("output4");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${id}/disable`, "POST", { reason: "maintenance" })).enabled).toBe(false);
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${id}/status`)).enabled).toBe(false);
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${id}/enable`, "POST")).enabled).toBe(true);
	await commitTransaction("output4", "txn-42");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${id}/availableResources`)).resources).toEqual(["txn-42"]);
	expect((await call(`/soho-service/api/noho/builds/output4/availableResources`)).resources).toEqual(["txn-42"]);
	await call(`/soho-service/api/noho/${dataset}/projections/second`, "DELETE");
	const remaining = (await call(`/soho-service/api/noho/${dataset}/projections3`)).projections.map((p: { projectionId: string }) => p.projectionId);
	expect(remaining).toEqual(expect.arrayContaining([id, "legacy"]));
	expect(remaining).not.toContain("second");
});

test("Noho friend columns, compaction and branch builds round-trip in postgres", async () => {
	const pid = "branch-test";
	await call(`/soho-service/api/noho/${dataset}/projections3`, "POST", { projectionId: "branch-test", projectionDatasetRid: "branch-output" });
	await call(`/soho-service/api/noho/${dataset}/friend-columns/source/friend`, "POST");
	await call(`/soho-service/api/noho/${dataset}/friend-columns/source/other`, "POST");
	expect((await call(`/soho-service/api/noho/${dataset}/friend-columns`)).friendColumns.source).toEqual(expect.arrayContaining(["friend", "other"]));
	await call(`/soho-service/api/noho/${dataset}/friend-columns/source/friend`, "DELETE");
	expect((await call(`/soho-service/api/noho/${dataset}/friend-columns`)).friendColumns.source).toEqual(["other"]);
	await call(`/soho-service/api/noho/${dataset}/friend-columns/source`, "DELETE");
	expect((await call(`/soho-service/api/noho/${dataset}/friend-columns`)).friendColumns.source).toBeUndefined();
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/compaction`, "POST", { type: "levelled", levelled: { maxLevel: 4 } });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/compaction`)).compaction.levelled.maxLevel).toBe(4);
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/compaction`, "DELETE");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/compaction`)).compaction).toBeNull();
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/builds/master`, "POST", { profiles: ["fast"], tombstones: ["old"] });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).profiles).toEqual(["fast"]);
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/builds/master`, "PUT", { profiles: ["slow"] });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).profiles).toEqual(["slow"]);
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/start/master`, "POST");
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/branch/master/event`, "POST", { message: "checkpoint" });
	expect(await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).toMatchObject({ status: "STARTED", events: [{ message: "checkpoint" }] });
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/branch/master/retry`, "POST", { attempt: 2 });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).status).toBe("RETRYING");
	await commitTransaction(dataset, "source-first");
	await commitTransaction(dataset, "source-next");
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/branch/master/done`, "POST", { transactionRid: "source-first" });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).status).toBe("SUCCEEDED");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/status`)).builds[0].transactionRid).toBe("source-first");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).tombstones).toEqual(["old"]);
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/master/cleanupTombstones`, "POST");
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).tombstones).toEqual([]);
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/mapping`, "POST", { ref: "source-first", transactionRid: "txn-42" });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/mapping/source-first`)).transactionRid).toBe("txn-42");
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/mapping`, "POST", { ref: "source-next", transactionRid: "txn-43", conditional: true });
	expect(await call(`/soho-service/api/noho/${dataset}/projections/${pid}/mapping/source-next`)).toBeNull();
	const processPath = `/soho-service/api/noho/${dataset}/projections/${pid}/mapping/conditional/master/process`;
	expect((await call(processPath, "POST", { ref: "source-next" })).processed).toBe(false);
	await commitTransaction("branch-output", "txn-43");
	expect((await call(processPath, "POST", { ref: "source-next" })).processed).toBe(true);
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/mapping/source-next`)).transactionRid).toBe("txn-43");
	const freshness = await call(`/soho-service/api/noho/${dataset}/projections/freshness/master?projectionIds=branch-test&branch=master`);
	expect(freshness.buildStatuses["branch-test"].record.type).toBe("complete");
	expect(freshness.result["branch-test"]).toEqual({ type: "built", built: { uncoveredTransactions: 1 } });
	const txPath = `/soho-service/api/noho/buildState/output4/txn-42`;
	await call(txPath, "POST", { state: "COMMITTED" });
	expect((await call(txPath)).state).toBe("COMMITTED");
	await call(`/soho-service/api/noho/projections/lost`, "POST", { builds: [{ datasetRid: dataset, projectionId: "branch-test", branch: "master" }] });
	expect((await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).status).toBe("LOST");
	await call(`/soho-service/api/noho/${dataset}/projections/${pid}/builds/master`, "DELETE");
	expect(await call(`/soho-service/api/noho/${dataset}/projections/${pid}/state/master`)).toBeNull();
	expect(await kvGet("noho-projection", JSON.stringify([dataset, "branch-test"]))).toMatchObject({ projectionId: "branch-test" });
});
