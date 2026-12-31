import { beforeAll, expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import { flush, resources } from "../lib/store";
import { repositoryLineage } from "../services/authoring";
import datasetMonocle, { tableMetadata } from "../services/dataset-monocle";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (_service: typeof tableMetadata, path: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const res = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, path);
	if (!res) throw new Error(`Unhandled ${path}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("TableMetadataService reads repository, folder, code status and stats from stores", async () => {
	const suffix = crypto.randomUUID();
	const folder = `ri.compass.main.folder.table-${suffix}`;
	const dataset = `ri.foundry.main.dataset.table-${suffix}`;
	const repo = `ri.stemma.main.repository.table-${suffix}`;
	const child = `ri.compass.main.folder.table-child-${suffix}`;
	const nested = `ri.foundry.main.dataset.table-nested-${suffix}`;
	const stamp = new Date().toISOString();
	resources.push(
		{ rid: folder, name: "table folder", type: "compass-folder", parent: "ri.compass.main.folder.proj-demo", createdBy: "test", createdAt: stamp, updatedAt: stamp },
		{ rid: dataset, name: "table dataset", type: "dataset", parent: folder, createdBy: "test", createdAt: stamp, updatedAt: stamp },
		{ rid: repo, name: "table repo", type: "code-repository", parent: folder, createdBy: "test", createdAt: stamp, updatedAt: stamp },
		{ rid: child, name: "nested folder", type: "compass-folder", parent: folder, createdBy: "test", createdAt: stamp, updatedAt: stamp },
		{ rid: nested, name: "nested dataset", type: "dataset", parent: child, createdBy: "test", createdAt: stamp, updatedAt: stamp },
	);
	await commitToBranch(repo, "master", "table output", new Map([["transforms-python/src/table.py", `from transforms.api import transform_df, Output\n@transform_df(Output("${dataset}"))\ndef compute(ctx):\n    return ctx\n`]]));
	expect((await call(repositoryLineage, "/monocle/api/table/repo", { repoRid: repo, branch: "master" })).rids).toEqual([dataset]);
	expect((await call(repositoryLineage, "/monocle/api/table/repo", { repoRid: "missing", branch: "master" })).rids).toEqual([]);
	expect((await call(tableMetadata, "/monocle/api/table/resources", { rids: [folder] })).rids).toEqual([dataset, nested]);
	expect((await call(tableMetadata, "/monocle/api/table/resources", { rids: [child, dataset] })).rids).toEqual([dataset, nested]);
	expect((await call(tableMetadata, "/monocle/api/table/resources", { rids: ["missing"] })).rids).toEqual([]);
	expect((await call(tableMetadata, "/monocle/api/table/resources", { rids: [dataset] })).rids).toEqual([dataset]);
	await flush();
	const childIndex = resources.findIndex((resource) => resource.rid === child);
	const [childResource] = resources.splice(childIndex, 1);
	try {
		expect((await call(tableMetadata, "/monocle/api/table/resources", { rids: [folder] })).rids).toEqual([dataset, nested]);
	} finally {
		resources.splice(childIndex, 0, childResource);
	}
	expect((await call(tableMetadata, "/monocle/api/table/code-status", { rids: [dataset, "missing"], branch: "master" })).status).toEqual({ [dataset]: "UP_TO_DATE", missing: "UNAVAILABLE" });
	expect((await call(tableMetadata, "/monocle/api/table/code-status", { rids: [dataset, nested], branch: "no-code" })).status).toEqual({ [dataset]: "UNAVAILABLE", [nested]: "UNAVAILABLE" });
	expect((await call(tableMetadata, "/monocle/api/table/code-status", { rids: [dataset, nested], branch: "no-code", fallbackBranches: ["master"] })).status).toEqual({ [dataset]: "UP_TO_DATE", [nested]: "UNAVAILABLE" });
	const stats = await call(datasetMonocle, "/monocle/api/table/stats", [{ datasetRid: dataset, branch: "master" }]);
	expect(stats.statsV2[0].datasetRid).toBe(dataset);
	expect(stats.statsV2[0].computedDatasetStats.rowCount).toBe(0);
	expect((await call(datasetMonocle, "/monocle/api/table/stats", [{ datasetRid: "ri.foundry.main.dataset.flights", branch: "master" }])).statsV2[0].computedDatasetStats.rowCount).toBeGreaterThan(0);
});
