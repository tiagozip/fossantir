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
	resources.push({ rid: datasetRid, name: "audit-log-export", type: "dataset", parent: null, createdBy: me.id, createdAt: now, updatedAt: now });
	branches.push({ id: "master", rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, datasetRid, parentBranchId: null, createdAt: now });
};

test("v3 exports matching audit records and persists organization, state, retention and cooldown", async () => {
	setup();
	await recordAudit({ action: "unit export", outcome: "success", path: "/fossantir/api/unit", detail: { organization: organizationRid, marker: "matching" } });
	await recordAudit({ action: "unit export", outcome: "success", path: "/fossantir/api/unit", detail: { organization: "another-org", marker: "excluded" } });
	const first = await call("/v3/orchestrate", "POST", { datasetRid, organizationRid });
	expect(first.status).toBe(200);
	expect(first.body.rowCount).toBe(1);
	const records = await findRecords(datasetRid, "action", ["unit export", "second event"], 100, "master");
	expect(records).toHaveLength(1);
	expect(records[0].detail).toContain("matching");
	const listing = await call("/v3/datasets", "PUT", { organizationRid });
	expect(listing.status).toBe(200);
	expect(listing.body.datasets).toEqual([first.body]);
	expect((await call("/v3/datasets", "PUT", { organizationRid: "another-org" })).body.datasets).toEqual([]);
	const update = await call(`/v3/updateExportState/${datasetRid}`, "POST", { cursor: "42" });
	expect(update.status).toBe(200);
	expect(update.body.cursor).toBe("42");
	const state = await call(`/v3/getExportState/${datasetRid}`);
	expect(state.status).toBe(200);
	expect(state.body).toEqual({ cursor: "42" });
	const retention = await call(`/v3/orchestrate/${datasetRid}`, "POST", { retentionDays: 1 });
	expect(retention.status).toBe(200);
	expect(retention.body.retentionDays).toBe(1);
	const cooldown = await call(`/v3/orchestrate/${datasetRid}/minimum-cooldown`, "POST", { minimumCooldownSeconds: 30 });
	expect(cooldown.status).toBe(200);
	expect(cooldown.body.minimumCooldownSeconds).toBe(30);
	const configured = (await call("/v3/datasets", "PUT", { organizationRid })).body.datasets[0];
	expect(configured).toMatchObject({ retentionDays: 1, minimumCooldownSeconds: 30, exportState: { cursor: "42" } });
	expect((await call("/v3/orchestrate", "POST", { datasetRid, organizationRid })).body.lastExportAt).toBe(first.body.lastExportAt);
	await call(`/v3/orchestrate/${datasetRid}/minimum-cooldown`, "POST", { minimumCooldownSeconds: 0 });
	await recordAudit({ action: "second event", outcome: "success", path: "/fossantir/api/unit", detail: { organization: organizationRid } });
	const second = await call("/v3/orchestrate", "POST", { datasetRid, organizationRid });
	expect(second.body.rowCount).toBe(2);
	expect(await findRecords(datasetRid, "action", ["unit export", "second event"], 100, "master")).toHaveLength(2);
	const iceberg = await call("/v3/orchestrateIceberg", "POST", { datasetRid, organizationRid });
	expect(iceberg.status).toBe(200);
	expect(iceberg.body.icebergTableRid).toStartWith("ri.iceberg.main.table.");
	const tableUrl = new URL(`http://localhost/iceberg/api/tables/${iceberg.body.icebergTableRid}`);
	const table = await dispatch(new Request(tableUrl), tableUrl, tableUrl.pathname);
	expect(table?.status).toBe(200);
	expect(await table?.json()).toMatchObject({ datasetRid, rowCount: 2 });
	expect((await call(`/v3/getExportState/ri.foundry.main.dataset.${crypto.randomUUID()}`)).status).toBe(404);
	expect((await call(`/v3/orchestrate/${datasetRid}`, "POST", { retentionDays: -1 })).status).toBe(400);
	expect((await call(`/v3/orchestrate/${datasetRid}/minimum-cooldown`, "POST", { minimumCooldownSeconds: -1 })).status).toBe(400);
});
