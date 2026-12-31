import { expect, test } from "bun:test";
import { recordAudit } from "../lib/audit";
import { findRecords } from "../lib/dataset-records";
import { branches, me, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await loadServices();
const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, body: await response.json() };
};
const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
const organizationRid = `ri.multipass..organization.${crypto.randomUUID()}`;
const setup = () => {
	const now = new Date().toISOString();
	resources.push({ rid: datasetRid, name: "audit-log-v2", type: "dataset", parent: null, createdBy: me.id, createdAt: now, updatedAt: now });
	for (const id of ["master", "archive"]) branches.push({ id, rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid, parentBranchId: id === "master" ? null : "master", createdAt: now });
};

test("v2 orchestrates datasets and branches, persists state, and cuts exports over", async () => {
	setup();
	await recordAudit({ action: "v2 event", outcome: "success", path: "/unit/v2", detail: { organization: organizationRid, marker: "initial" } });
	await recordAudit({ action: "excluded v2 event", outcome: "success", path: "/unit/v2", detail: { organization: "other" } });
	const master = await call("/v2/orchestrate", "POST", { datasetRid, organizationRid });
	expect(master.status).toBe(200);
	expect(master.body).toMatchObject({ datasetRid, branchId: "master", rowCount: 1 });
	expect(await findRecords(datasetRid, "action", ["v2 event"], 10, "master")).toHaveLength(1);
	const branch = await call("/v2/orchestrateBranch", "POST", { datasetRid, organizationRid, branchId: "archive" });
	expect(branch.status).toBe(200);
	expect(branch.body).toMatchObject({ datasetRid, branchId: "archive", rowCount: 1 });
	expect(await findRecords(datasetRid, "action", ["v2 event"], 10, "archive")).toHaveLength(1);
	const listing = await call(`/v2/datasets/${organizationRid}`);
	expect(listing.status).toBe(200);
	expect(listing.body.datasets.map((entry: { branchId: string }) => entry.branchId).sort()).toEqual(["archive", "master"]);
	expect((await call("/v2/datasets/another-org")).body.datasets).toEqual([]);
	const update = await call(`/v2/updateExportState/${datasetRid}/archive`, "POST", { cursor: "archive-7" });
	expect(update.status).toBe(200);
	expect(update.body).toEqual({ cursor: "archive-7" });
	expect((await call(`/v2/getExportState/${datasetRid}/archive`)).body).toEqual({ cursor: "archive-7" });
	const retention = await call(`/v2/orchestrate/${datasetRid}`, "POST", { branchId: "archive", retentionDays: 4 });
	expect(retention.status).toBe(200);
	expect(retention.body.retentionDays).toBe(4);
	await recordAudit({ action: "v2 cutover event", outcome: "success", path: "/unit/v2", detail: { organization: organizationRid } });
	const cutover = await call("/v2/cutoverBranch", "POST", { datasetRid, fromBranchId: "master", toBranchId: "archive" });
	expect(cutover.status).toBe(200);
	expect(cutover.body).toMatchObject({ datasetRid, fromBranchId: "master", toBranchId: "archive", status: "SUCCEEDED" });
	const status = await call(`/v2/cutoverBranch/${cutover.body.id}`);
	expect(status.status).toBe(200);
	expect(status.body).toEqual(cutover.body);
	expect(await findRecords(datasetRid, "action", ["v2 event", "v2 cutover event"], 10, "archive")).toHaveLength(2);
	expect((await call(`/v2/getExportState/${datasetRid}/archive`)).body).toEqual({ cursor: "archive-7" });
	expect((await call(`/v2/orchestrate/${datasetRid}`, "POST", { branchId: "archive", retentionDays: -1 })).status).toBe(400);
	expect((await call("/v2/orchestrateBranch", "POST", { datasetRid, organizationRid, branchId: "missing" })).status).toBe(404);
	expect((await call(`/v2/cutoverBranch/${crypto.randomUUID()}`)).status).toBe(404);
});
