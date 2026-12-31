import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import { files, resources, schemas, transactions } from "../lib/store";
import contour from "../services/contour";

registerExtraSeed();

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const response = await contour.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	expect(response).toBeInstanceOf(Response);
	expect(response?.status).toBe(200);
	return (response as Response).json();
};

const ORDERS = "ri.foundry.main.dataset.orders";

test("analysis dataset operations resolve sources, materialize versioned nodes and advance freshness", async () => {
	const analysis = await call("/analyses/create-analysis/v3?name=DatasetOps", "POST");
	const ref = await call("/refs", "POST", { id: ORDERS, refName: "Orders" });
	const id = ref.id.rid;
	const node = ref.head.id;
	const base = `/datasets/refs/${id}`;
	const source = { type: "initial", identifier: `${ORDERS}:master` };
	expect(await call(base, "POST", { parameters: {} })).toEqual([source]);
	const initial = await call(`${base}/nodes/${node}/are-source-datasets-outdated`, "POST", {});
	expect(initial.isUpdateable).toBe(false);
	const txn = transactions.find((item) => item.datasetRid === ORDERS && item.status === "COMMITTED");
	if (!txn) throw new Error("missing source transaction");
	const oldStamp = txn.closedAt;
	txn.closedAt = new Date(Date.now() + 60_000).toISOString();
	try {
		const stale = await call(`${base}/nodes/${node}/are-source-datasets-outdated`, "POST", {});
		expect(stale.updateableSetDescriptions).toEqual([source]);
		const request = { datasetUpdatableRequests: [{ refId: { rid: id }, nodeId: { id: node } }] };
		const batch = await call("/datasets/batch/refs/update-outdated-datasets", "POST", request);
		expect(batch[0].updatedRef.id.rid).toBe(id);
		expect((await call(`${base}/nodes/${node}/are-source-datasets-outdated`, "POST", {})).isUpdateable).toBe(false);
		txn.closedAt = new Date(Date.now() + 120_000).toISOString();
		expect((await call(`${base}/nodes/${node}/are-source-datasets-outdated`, "POST", {})).isUpdateable).toBe(true);
		const byRid = await call("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", { refRids: [{ rid: id }] });
		expect(byRid[0].updatedRef.version.version).toBeGreaterThan(batch[0].updatedRef.version.version);
		expect((await call(`${base}/nodes/${node}/are-source-datasets-outdated`, "POST", {})).isUpdateable).toBe(false);
	} finally {
		txn.closedAt = oldStamp;
	}

	const extra = files.find((item) => item.datasetRid === ORDERS && item.transactionRid === txn.rid);
	if (!extra) throw new Error("missing source file");
	const originalPath = extra.path;
	extra.path = `status=delivered/${originalPath}`;
	try {
		const partition = await call(`${base}/source-dataset-partitioning`);
		expect(partition.partitionColumns).toEqual(["status"]);
		expect(partition.partitionInfo[0].hive.columns).toEqual(["status"]);
		expect(await call(`${base}/get-dataset-partition-warnings`)).toEqual([]);
		extra.path = `unknown=foo/${originalPath}`;
		const warnings = await call(`${base}/get-dataset-partition-warnings`);
		expect(warnings[0].column).toBe("unknown");
	} finally {
		extra.path = originalPath;
	}

	await call(`/analyses/${analysis.rid}/metadata/refs`, "POST", { refId: id });
	expect(await call(`${base}/enable-project-scope`, "PUT")).toBe(true);
	expect(await call(`/datasets/analysis/${analysis.rid}/uses-project-scope`)).toBe(true);

	const savePaths = [
		`${base}/nodes/${node}/save-as-dataset`,
		`${base}/nodes/${node}/dynamic/save-as-dataset`,
		`${base}/4/nodes/${node}/save-as-dataset`,
		`${base}/4/nodes/${node}/save-as-user-scoped-dataset`,
	];
	const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	for (const [index, path] of savePaths.entries()) {
		const result = await call(path, "PUT", { datasetId: { rid: datasetRid }, datasetName: `Saved ${index}`, parameters: { parameters: { index } } });
		expect(result.datasetId.rid).toBe(datasetRid);
		expect(result.nodeId.id).toBe(node);
		expect(resources.find((item) => item.rid === datasetRid)?.name).toBe(`Saved ${index}`);
		expect(transactions.filter((item) => item.datasetRid === datasetRid && item.status === "COMMITTED")).toHaveLength(index + 1);
	}
	const updates = [
		`${base}/nodes/${node}/update-saved-dataset`,
		`${base}/nodes/${node}/update-saved-dataset-v2`,
		`${base}/4/nodes/${node}/update-saved-dataset`,
		`${base}/4/nodes/${node}/update-saved-dataset-v2`,
	];
	for (const [index, path] of updates.entries()) {
		const result = await call(path, "PUT", { parameters: { parameters: { revision: index } } });
		expect(result.datasetId.rid).toBe(datasetRid);
		expect(result.parametersByBranch.master.parameters.revision).toBe(index);
		expect(transactions.filter((item) => item.datasetRid === datasetRid && item.status === "COMMITTED")).toHaveLength(savePaths.length + index + 1);
	}
	expect((await call(`${base}/saved-dataset`)).datasetId.rid).toBe(datasetRid);
	const preview = await call(`/dataset-preview/v2/${datasetRid}/branches/master/async`);
	expect(preview.type).toBe("success");
	expect(preview.success.rows).toHaveLength(24);
	expect(files.some((file) => file.datasetRid === datasetRid && file.content.includes("order_id"))).toBe(true);
	expect(schemas.find((entry) => entry.datasetRid === datasetRid)?.fields.length).toBeGreaterThan(0);
	for (const path of [`${base}/4/nodes/${node}/update-outdated-datasets`, `/datasets/v2/refs/${id}/4/nodes/${node}/update-outdated-datasets`]) {
		const result = await call(path, "PUT", {});
		expect(result.updatedRef.id.rid).toBe(id);
	}
	const persisted = await kvGet<{ savedDatasets: Array<[string, { datasetId: { rid: string } }]> }>("contour", "state");
	expect(persisted?.savedDatasets.find(([key]) => key === id)?.[1].datasetId.rid).toBe(datasetRid);
});
