import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { getRef } from "../lib/contour-paths";
import { registerExtraSeed } from "../lib/seed-extra";
import { files, flush, resources, transactions } from "../lib/store";
import { dispatch, loadServices } from "../router";

registerExtraSeed();
beforeAll(async () => {
	await loadServices();
});

const call = async (path: string, method = "GET", value?: unknown) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: value === undefined ? undefined : JSON.stringify(value),
	});
	const response = await dispatch(req, url, url.pathname);
	expect(response).toBeInstanceOf(Response);
	return response as Response;
};
const data = async (path: string, method = "GET", value?: unknown) => {
	const response = await call(path, method, value);
	expect(response.status).toBe(200);
	return response.json();
};
const sourceRef = async () => data("/refs", "POST", { id: "ri.foundry.main.dataset.orders", refName: "Orders" });
const preview = async (rid: string) => {
	const result = (await data(`/dataset-preview/v2/${rid}/branches/master/async`)).success;
	return result.rows.map((row: unknown[]) => Object.fromEntries(result.foundryFields.map((field: { name: string }, index: number) => [field.name, row[index]])));
};
const filtered = async (ref: { id: { rid: string } }) => {
	const boards = structuredClone((await import("../../scripts/contour-app/orders-boards.json")).default);
	return (await data(`/refs/${ref.id.rid}/nodes`, "POST", boards[0])).metadata.id.id as string;
};

for (const template of [
	"/datasets/refs/{refId}/{version}/nodes/{nodeId}/save-as-dataset",
	"/datasets/refs/{refId}/{version}/nodes/{nodeId}/save-as-user-scoped-dataset",
	"/datasets/refs/{refId}/nodes/{nodeId}/dynamic/save-as-dataset",
	"/datasets/refs/{refId}/nodes/{nodeId}/save-as-dataset",
]) {
	test(`${template} materializes evaluated node rows and persists the saved reference`, async () => {
		const ref = await sourceRef();
		const node = await filtered(ref);
		const path = template.replace("{refId}", ref.id.rid).replace("{version}", String(getRef(ref.id.rid)?.version.version)).replace("{nodeId}", node);
		const name = `Saved ${crypto.randomUUID()}`;
		const saved = await data(path, "PUT", { datasetName: name, folderRid: "ri.compass.main.folder.0", parameters: { parameters: {} } });
		expect(saved.refId).toEqual(ref.id);
		expect(saved.nodeId).toEqual({ id: node });
		expect(resources.find((r) => r.rid === saved.datasetId.rid)?.name).toBe(name);
		const rows = await preview(saved.datasetId.rid);
		expect(rows).toHaveLength(15);
		expect(rows.every((row: Record<string, unknown>) => row.status === "delivered")).toBe(true);
		expect(await data(`/datasets/refs/${ref.id.rid}/saved-dataset`)).toEqual(saved);
		const state = await kvGet<{ savedDatasets: Array<[string, unknown]> }>("contour", "state");
		expect(state?.savedDatasets.find(([rid]) => rid === ref.id.rid)?.[1]).toEqual(saved);
		await flush();
	});
}

for (const template of [
	"/datasets/refs/{refId}/{version}/nodes/{nodeId}/update-saved-dataset",
	"/datasets/refs/{refId}/{version}/nodes/{nodeId}/update-saved-dataset-v2",
	"/datasets/refs/{refId}/nodes/{nodeId}/update-saved-dataset",
	"/datasets/refs/{refId}/nodes/{nodeId}/update-saved-dataset-v2",
]) {
	test(`${template} replaces saved output with a new committed snapshot`, async () => {
		const ref = await sourceRef();
		const saved = await data(`/datasets/refs/${ref.id.rid}/nodes/${ref.head.id}/save-as-dataset`, "PUT", { datasetName: "Refresh target" });
		expect(await preview(saved.datasetId.rid)).toHaveLength(24);
		const before = transactions.filter((txn) => txn.datasetRid === saved.datasetId.rid).length;
		const node = await filtered(ref);
		const path = template.replace("{refId}", ref.id.rid).replace("{version}", String(getRef(ref.id.rid)?.version.version)).replace("{nodeId}", node);
		const updated = await data(path, "PUT", { parameters: { parameters: {} } });
		expect(updated.datasetId).toEqual(saved.datasetId);
		expect(updated.nodeId.id).toBe(node);
		expect(transactions.filter((txn) => txn.datasetRid === saved.datasetId.rid)).toHaveLength(before + 1);
		const rows = await preview(saved.datasetId.rid);
		expect(rows).toHaveLength(15);
		expect(rows.every((row: Record<string, unknown>) => row.status === "delivered")).toBe(true);
		await flush();
	});
}

test("versioned and batch refresh mark changed sources current and bump the real reference version", async () => {
	const original = await sourceRef();
	const saved = await data(`/datasets/refs/${original.id.rid}/nodes/${original.head.id}/save-as-dataset`, "PUT", { datasetName: "Freshness source" });
	const ref = await data("/refs", "POST", { id: saved.datasetId.rid });
	const statusPath = `/datasets/refs/${ref.id.rid}/nodes/${ref.head.id}/are-source-datasets-outdated`;
	expect(await data(statusPath, "POST", {})).toEqual({ isUpdateable: false });
	const txn = transactions.find((entry) => entry.datasetRid === saved.datasetId.rid);
	if (!txn) throw new Error("missing source transaction");
	txn.closedAt = new Date(Date.now() + 60000).toISOString();
	expect((await data(statusPath, "POST", {})).isUpdateable).toBe(true);
	const version = getRef(ref.id.rid)?.version.version ?? 0;
	const result = await data(`/datasets/refs/${ref.id.rid}/${version}/nodes/${ref.head.id}/update-outdated-datasets`, "PUT", {});
	expect(result.updatedRef.version.version).toBe(version + 1);
	expect(await data(statusPath, "POST", {})).toEqual({ isUpdateable: false });
	txn.closedAt = new Date(Date.now() + 120000).toISOString();
	expect((await data(statusPath, "POST", {})).isUpdateable).toBe(true);
	const batch = await data("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", [ref.id.rid]);
	expect(batch[0].updatedRef.id).toEqual(ref.id);
	expect(batch[0].updatedRef.version.version).toBe(version + 2);
	expect(await data(statusPath, "POST", {})).toEqual({ isUpdateable: false });
	const state = await kvGet<{ sourceUpdates: Array<[string, string]>; refs: Array<{ id: { rid: string }; version: { version: number } }> }>("contour", "state");
	expect(state?.refs.find((entry) => entry.id.rid === ref.id.rid)?.version.version).toBe(version + 2);
	expect(state?.sourceUpdates.find(([key]) => key === `${ref.id.rid}\n${ref.head.id}`)?.[1]).toContain(txn.closedAt);
	expect((await call("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", [ref.id.rid, "absent"])).status).toBe(404);
	expect(getRef(ref.id.rid)?.version.version).toBe(version + 2);
	for (const invalid of [{}, null, [null]]) {
		expect((await call("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", invalid)).status).toBe(400);
	}
	expect(getRef(ref.id.rid)?.version.version).toBe(version + 2);
});

test("batch ref-rid refresh updates every selected ref and leaves unselected refs unchanged", async () => {
	const selected = await Promise.all([sourceRef(), sourceRef()]);
	const unselected = await sourceRef();
	const versions = selected.map((ref) => getRef(ref.id.rid)?.version.version ?? 0);
	const unchangedVersion = getRef(unselected.id.rid)?.version.version;
	const result = await data("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", selected.map((ref) => ref.id.rid));
	expect(result).toHaveLength(2);
	for (const [index, ref] of selected.entries()) {
		expect(result[index].updated).toBe(true);
		expect(result[index].updatedRef.id).toEqual(ref.id);
		expect(result[index].updatedRef.version.version).toBe(versions[index] + 1);
		const read = await data(`/refs/${ref.id.rid}`);
		expect(read.version.version).toBe(versions[index] + 1);
	}
	expect(getRef(unselected.id.rid)?.version.version).toBe(unchangedVersion);
	const state = await kvGet<{ refs: Array<{ id: { rid: string }; version: { version: number } }> }>("contour", "state");
	for (const [index, ref] of selected.entries()) {
		expect(state?.refs.find((entry) => entry.id.rid === ref.id.rid)?.version.version).toBe(versions[index] + 1);
	}
	expect(await data("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", [])).toEqual([]);
	expect(getRef(unselected.id.rid)?.version.version).toBe(unchangedVersion);
	const wrapped = await data("/datasets/batch/refs/update-outdated-datasets-for-ref-rids", "POST", { refRids: [selected[0].id.rid] });
	expect(wrapped).toHaveLength(1);
	expect(wrapped[0].updatedRef.version.version).toBe(versions[0] + 2);
	expect((await data(`/refs/${selected[1].id.rid}`)).version.version).toBe(versions[1] + 1);
	const persisted = await kvGet<{ refs: Array<{ id: { rid: string }; version: { version: number } }> }>("contour", "state");
	expect(persisted?.refs.find((entry) => entry.id.rid === selected[0].id.rid)?.version.version).toBe(versions[0] + 2);
});

test("project scope persists for the selected ref and partition metadata follows committed file paths and schema", async () => {
	const original = await sourceRef();
	const saved = await data(`/datasets/refs/${original.id.rid}/nodes/${original.head.id}/save-as-dataset`, "PUT", { datasetName: "Partition source" });
	const ref = await data("/refs", "POST", { id: saved.datasetId.rid });
	const info = `/datasets/refs/${ref.id.rid}/nodes/${ref.head.id}/dataset-saving-info`;
	expect((await data(info, "POST", {})).refUsesProjectScope).toBe(false);
	expect(await data(`/datasets/refs/${ref.id.rid}/enable-project-scope`, "PUT")).toBe(true);
	expect((await data(info, "POST", {})).refUsesProjectScope).toBe(true);
	const state = await kvGet<{ projectScopedRefs: string[] }>("contour", "state");
	expect(state?.projectScopedRefs).toContain(ref.id.rid);
	expect((await data(`/datasets/refs/${original.id.rid}/nodes/${original.head.id}/dataset-saving-info`, "POST", {})).refUsesProjectScope).toBe(false);
	const partition = `/datasets/refs/${ref.id.rid}/source-dataset-partitioning`;
	const warnings = `/datasets/refs/${ref.id.rid}/get-dataset-partition-warnings`;
	expect((await data(partition)).isPartitioned).toBe(false);
	expect(await data(warnings)).toEqual([]);
	const file = files.find((entry) => entry.datasetRid === saved.datasetId.rid);
	if (!file) throw new Error("missing committed file");
	file.path = "status=delivered/missing_partition=EU/part-00000.csv";
	expect(await data(partition)).toMatchObject({ isPartitioned: true, partitionColumns: ["status", "missing_partition"] });
	const found = await data(warnings);
	expect(found).toHaveLength(1);
	expect(found[0]).toMatchObject({ datasetRid: saved.datasetId.rid, column: "missing_partition" });
	file.path = "status=delivered/part-00000.csv";
	expect(await data(warnings)).toEqual([]);
	await flush();
});
