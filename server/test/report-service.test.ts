import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import report, { type Report } from "../services/report";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${report.prefix}${path}`);
	const req = new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) });
	const response = await report.handle({ req, url, path: url.pathname, method, body: async () => data });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("report creation, edits, copy and replacement survive in the report store", async () => {
	const created = [];
	for (const path of ["/service/v0/create", "/service/v0/create-autosaved", "/service/v1/create-autosaved"]) {
		const result = await call(path, "POST", { name: path, description: "initial", parentFolderId: "ri.compass.main.folder.home" });
		created.push(result.rid);
		expect((await call(`/service/v1/${result.rid}`)).title).toBe(path);
		expect(await call(`/service/v0/${result.rid}/has-creator`)).toBe(true);
	}
	const rid = created[0];
	await call(`/service/v0/${rid}/edit/description`, "POST", "revised description");
	expect((await call(`/service/v1/${rid}`)).description).toBe("revised description");
	const added = await call(`/service/v1/${rid}/add`, "POST", { widgetType: "TEXT", widgetState: { version: "0.2.0", contentV2: { ops: [{ insert: "stored text" }] } } });
	const widget = added.widgetId;
	await call(`/service/v0/${rid}/edit/widget/${widget}/description`, "POST", { valueV2: { ops: [{ insert: "widget description" }] } });
	const state = (await call(`/service/v1/${rid}`)).state;
	expect(state.widgets[widget].metadata.description.valueV2.ops).toEqual([{ insert: "widget description" }]);
	const updated = await call(`/service/v1/${rid}/widget/${widget}/get-updated-widget-state`, "POST", { widgetState: { version: "stale" } });
	expect(updated.contentV2.ops).toEqual([{ insert: "stored text" }]);
	expect(await call(`/service/v1/${rid}/widget/${widget}/update-status`, "POST", { widgetState: updated })).toEqual({ updateStatus: "CURRENT" });
	expect(await call(`/service/v1/${rid}/widget/${widget}/update-status`, "POST", { widgetState: { version: "stale" } })).toEqual({ updateStatus: "OUTDATED_LOGIC" });
	expect(await call(`/service/v1/${rid}/widget/missing/update-status`, "POST", {})).toEqual({ updateStatus: "DELETED" });
	const copy = await call(`/service/v1/${rid}/duplicate`, "POST", { title: "Independent copy" });
	expect(copy.rid).not.toBe(rid);
	expect(copy.reportState.widgets[widget]).toEqual(state.widgets[widget]);
	await call(`/service/v1/${rid}/update`, "POST", { title: "Edited", description: "new", reportState: state });
	expect((await call(`/service/v1/${rid}`)).title).toBe("Edited");
	expect((await call(`/service/v1/${copy.rid}`)).title).toBe("Independent copy");
	await call("/service/v2/replace/state", "POST", { reportRid: rid, state: { ...state, widgets: {}, layout: { rows: {}, rowOrder: [] } } });
	expect((await call(`/service/v1/${rid}`)).state.widgets).toEqual({});
	expect((await call(`/service/v1/${copy.rid}`)).state.widgets[widget]).toEqual(state.widgets[widget]);
	expect(await call(`/service/v1/${rid}/exportUpgrade`)).toEqual({ canUpgrade: true });
	const persisted = await kvGet<Report[]>("report", "reports");
	expect(persisted?.find((entry) => entry.rid === rid)).toMatchObject({ title: "Edited", description: "new", state: { widgets: {} } });
	for (const id of [...created, copy.rid]) await call(`/service/v0/${id}`, "DELETE");
});

test("report service metadata reads configured values and allocates registered client identities", async () => {
	const previous = await kvGet("report", "service-info");
	try {
		await kvSet("report", "service-info", { type: "report", version: "1.2.3" });
		expect(await call("/service/v0/type")).toEqual({ type: "report" });
		expect(await call("/service/v0/version")).toEqual({ version: "1.2.3" });
		await kvSet("report", "service-info", { type: "report", version: "1.2.4" });
		expect(await call("/service/v0/version")).toEqual({ version: "1.2.4" });
		const first = await call("/service/v0/generate-client-id");
		const second = await call("/service/v0/generate-client-id");
		expect(second.clientId).not.toBe(first.clientId);
		expect(await kvGet("report-clients", first.clientId)).toMatchObject({ userId: expect.any(String), createdAt: expect.any(String) });
	} finally {
		await kvSet("report", "service-info", previous ?? { type: "report", version: "1.0.0" });
	}
});
