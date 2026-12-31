import { expect, test } from "bun:test";
import type { Ctx } from "../router";
import phonograph2 from "../services/phonograph2";
import phonograph2Objects from "../services/phonograph2-objects";
import provenance from "../services/provenance";
import quiver from "../services/quiver";
import report from "../services/report";
import repositoryBootstrapper from "../services/repository-bootstrapper";
import resourcePolicyManager from "../services/resource-policy-manager";
import resourceRenderer from "../services/resource-renderer";
import rosetta from "../services/rosetta";

const cases = [
	{
		name: "phonograph2-objects",
		service: phonograph2Objects,
		path: "/phonograph2/api/objects/load",
		method: "POST",
	},
	{
		name: "phonograph2",
		service: phonograph2,
		path: "/phonograph2/api/registry/bulk/tables/metadata",
		method: "POST",
	},
	{
		name: "provenance",
		service: provenance,
		path: "/provenance/api/provenance/resources/ri.compass.main.folder.root",
		method: "GET",
	},
	{
		name: "quiver",
		service: quiver,
		path: "/quiver/api/artifacts/v1/batch-32/history",
		method: "GET",
	},
	{
		name: "report",
		service: report,
		path: "/foundry-report/api/service/v1/list",
		method: "GET",
	},
	{
		name: "resource-policy-manager",
		service: resourcePolicyManager,
		path: "/resource-policy-manager/api/resource-queues/all",
		method: "POST",
	},
	{
		name: "rosetta",
		service: rosetta,
		path: "/documentation/api/metadata/homepage-config",
		method: "GET",
	},
];

for (const { name, service, path, method } of cases) {
	test(`${name} returns a 200 JSON object`, async () => {
		expect(service).toBeDefined();
		const url = new URL(`http://localhost${path}`);
		const ctx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		try {
			const res = await service.handle(ctx);
			expect(res).toBeDefined();
			if (!res) return;
			expect(res.status).toBe(200);
			const data = await res.json();
			expect(data).not.toBeNull();
			expect(typeof data).toBe("object");
		} catch (error) {
			throw new Error(`${name} smoke test failed`, { cause: error });
		}
	});
}

test.failing("repository-bootstrapper has no 200 route and currently returns 404", async () => {
	expect(repositoryBootstrapper).toBeDefined();
	const path = "/repository-bootstrapper/api";
	const method = "GET";
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	try {
		const res = await repositoryBootstrapper.handle(ctx);
		expect(res).toBeDefined();
		if (!res) return;
		expect(res.status).toBe(200);
		const data = await res.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
	} catch (error) {
		throw new Error("repository-bootstrapper smoke test failed", {
			cause: error,
		});
	}
});

test("resource-renderer returns a 200 JSON status object", async () => {
	expect(resourceRenderer).toBeDefined();
	const path = "/resource-renderer/api/render/submit";
	const method = "POST";
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => ({}),
	};
	try {
		const submitted = await resourceRenderer.handle(ctx);
		expect(submitted).toBeDefined();
		if (!submitted) return;
		expect(submitted.status).toBe(200);
		const rid = await submitted.json();
		expect(typeof rid).toBe("string");
		const path = `/resource-renderer/api/render/${encodeURIComponent(rid)}/status`;
		const method = "GET";
		const url = new URL(`http://localhost${path}`);
		const statusCtx: Ctx = {
			path,
			url,
			method,
			req: new Request(url, { method }),
			body: async () => ({}),
		};
		const res = await resourceRenderer.handle(statusCtx);
		expect(res).toBeDefined();
		if (!res) return;
		expect(res.status).toBe(200);
		const data = await res.json();
		expect(data).not.toBeNull();
		expect(typeof data).toBe("object");
		expect(data.status).toBe("SUCCEEDED");
		expect(typeof data.duration?.start).toBe("string");
		expect(typeof data.duration?.end).toBe("string");

		const downloadPath = `/resource-renderer/api/render/${encodeURIComponent(rid)}/download`;
		const downloadUrl = new URL(`http://localhost${downloadPath}`);
		const downloadRes = await resourceRenderer.handle({
			path: downloadPath,
			url: downloadUrl,
			method: "GET",
			req: new Request(downloadUrl, { method: "GET" }),
			body: async () => ({}),
		});
		expect(downloadRes).toBeDefined();
		if (!downloadRes) return;
		expect(downloadRes.status).toBe(200);
		expect(downloadRes.headers.get("content-type")).toBe(
			"application/octet-stream",
		);
		const pdfBytes = new Uint8Array(await downloadRes.arrayBuffer());
		expect(Buffer.from(pdfBytes.subarray(0, 5)).toString("utf8")).toBe("%PDF-");

		const cancelPath = `/resource-renderer/api/render/${encodeURIComponent(rid)}/cancel`;
		const cancelUrl = new URL(`http://localhost${cancelPath}`);
		const cancelRes = await resourceRenderer.handle({
			path: cancelPath,
			url: cancelUrl,
			method: "PUT",
			req: new Request(cancelUrl, { method: "PUT" }),
			body: async () => ({}),
		});
		expect(cancelRes?.status).toBe(204);

		const canceledDownload = await resourceRenderer.handle({
			path: downloadPath,
			url: downloadUrl,
			method: "GET",
			req: new Request(downloadUrl, { method: "GET" }),
			body: async () => ({}),
		});
		expect(canceledDownload?.status).toBe(409);
	} catch (error) {
		throw new Error("resource-renderer smoke test failed", { cause: error });
	}
});

test("foundry-report serves seeded reports, state, widgets, snapshots, OT, and edits", async () => {
	const call = async (
		method: string,
		path: string,
		payload?: unknown,
	): Promise<{ status: number; data: any }> => {
		const url = new URL(`http://localhost${path}`);
		const bodyBytes =
			payload instanceof Uint8Array
				? payload
				: payload !== undefined
					? new TextEncoder().encode(JSON.stringify(payload))
					: undefined;
		const ctx: Ctx = {
			path: url.pathname,
			url,
			method,
			req: new Request(url, { method, body: bodyBytes }),
			body: async () => payload ?? {},
		};
		const res = await report.handle(ctx);
		expect(res).toBeDefined();
		const data = await res!.json();
		return { status: res!.status, data };
	};

	const listRes = await call("GET", "/foundry-report/api/service/v1/list");
	expect(listRes.status).toBe(200);
	expect(Array.isArray(listRes.data)).toBe(true);
	expect(listRes.data.length).toBeGreaterThanOrEqual(2);

	const seededRid = "ri.report.main.report.00000000-0000-4000-8000-000000000001";
	const stateRes = await call("POST", "/foundry-report/api/service/v2/get/state", {
		reportRid: seededRid,
	});
	expect(stateRes.status).toBe(200);
	expect(stateRes.data.version).toBe("0.3.0");
	expect(Array.isArray(stateRes.data.layout.rowOrder)).toBe(true);
	expect(stateRes.data.layout.rowOrder.length).toBeGreaterThanOrEqual(3);
	expect(typeof stateRes.data.widgets).toBe("object");
	expect(stateRes.data.preferences.parametersBarStyle).toBe("TOOLBAR");

	const widgetEntries = Object.values(stateRes.data.widgets) as any[];
	const widgetTypes = new Set(widgetEntries.map((w) => w.type));
	expect(widgetTypes.has("TEXT")).toBe(true);
	expect(widgetTypes.has("TABLE")).toBe(true);
	expect(widgetTypes.has("RESOURCE")).toBe(true);
	for (const w of widgetEntries) {
		expect(w.widgetState).toBeDefined();
		expect(w.state).toEqual(w.widgetState);
		expect(w.metadata.description.valueV2.ops).toBeDefined();
	}

	const seededRid2 = "ri.report.main.report.00000000-0000-4000-8000-000000000002";
	const stateRes2 = await call("POST", "/foundry-report/api/service/v2/get/state", {
		reportRid: seededRid2,
	});
	expect(stateRes2.status).toBe(200);
	const widgetTypes2 = new Set(
		(Object.values(stateRes2.data.widgets) as any[]).map((w) => w.type),
	);
	expect(widgetTypes2.has("PAGE_BREAK")).toBe(true);

	const otLoad = await call(
		"GET",
		`/foundry-report/api/ot/artifact/_load/${encodeURIComponent(seededRid)}`,
	);
	expect(otLoad.status).toBe(200);
	expect(otLoad.data.artifact.layout.rowOrder).toEqual(
		stateRes.data.layout.rowOrder,
	);
	expect(typeof otLoad.data.revisionId).toBe("number");

	const createV1 = await call("POST", "/foundry-report/api/service/v1/create", {
		title: "Quarterly Review",
		description: "Created in test",
		parentRid: "ri.compass.main.folder.home",
	});
	expect(createV1.status).toBe(200);
	const createdRid = createV1.data.rid;
	expect(createdRid).toStartWith("ri.report.main.report.");

	const addWidget = await call(
		"POST",
		`/foundry-report/api/service/v1/${encodeURIComponent(createdRid)}/add`,
		{
			widgetType: "TABLE",
			title: "Metrics Table",
			widgetState: {
				version: "0.1.0",
				numRows: 2,
				numColumns: 2,
				data: [
					["Col A", "Col B"],
					["1", "2"],
				],
			},
		},
	);
	expect(addWidget.status).toBe(200);
	const addedWidgetId = addWidget.data.widgetId;
	expect(addedWidgetId).toStartWith("ri.report.main.widget.");

	const editTitle = await call(
		"POST",
		`/foundry-report/api/service/v0/${encodeURIComponent(createdRid)}/edit/title`,
		{ title: "Updated Quarterly Review" },
	);
	expect(editTitle.status).toBe(200);
	expect(editTitle.data.title).toBe("Updated Quarterly Review");

	const editWidgetTitle = await call(
		"POST",
		`/foundry-report/api/service/v0/${encodeURIComponent(createdRid)}/edit/widget/${encodeURIComponent(addedWidgetId)}/title`,
		{ title: "Renamed Table" },
	);
	expect(editWidgetTitle.status).toBe(200);
	expect(editWidgetTitle.data.metadata.title).toBe("Renamed Table");

	const updateStatus = await call(
		"POST",
		`/foundry-report/api/service/v2/${encodeURIComponent(createdRid)}/widget/${encodeURIComponent(addedWidgetId)}/update-status`,
		{},
	);
	expect(updateStatus.status).toBe(200);
	expect(updateStatus.data.updateStatus).toBe("CURRENT");

	const dupWidget = await call(
		"GET",
		`/foundry-report/api/service/v1/${encodeURIComponent(createdRid)}/duplicate/widget/${encodeURIComponent(addedWidgetId)}`,
	);
	expect(dupWidget.status).toBe(200);
	expect(dupWidget.data.widgetId).not.toBe(addedWidgetId);
	expect(dupWidget.data.widgetType).toBe("TABLE");

	const access = await call(
		"GET",
		`/foundry-report/api/service/v1/${encodeURIComponent(createdRid)}/access`,
	);
	expect(access.status).toBe(200);
	expect(access.data.canEdit).toBe(true);

	const params = await call(
		"GET",
		`/foundry-report/api/service/v1/${encodeURIComponent(seededRid)}/params`,
	);
	expect(params.status).toBe(200);
	expect(params.data["param-region"].displayName).toBe("Region Filter");

	const otApply = await call(
		"POST",
		`/foundry-report/api/ot/artifact/_apply/${encodeURIComponent(createdRid)}?baseRevisionId=1&clientId=test-client`,
		[
			{
				type: "REPORT/EDIT_REPORT_PREFERENCES/V0",
				payload: {
					newReportPreferences: {
						displayAsFullWidth: true,
					},
				},
			},
		],
	);
	expect(otApply.status).toBe(200);
	expect(otApply.data.operations.length).toBe(1);

	const snapshots = await call(
		"GET",
		`/foundry-report/api/service/v2/${encodeURIComponent(createdRid)}/snapshots`,
	);
	expect(snapshots.status).toBe(200);
	expect(snapshots.data.snapshotTimes.length).toBeGreaterThanOrEqual(2);

	const restore = await call(
		"POST",
		`/foundry-report/api/service/v2/${encodeURIComponent(createdRid)}/restore`,
		{ timestamp: snapshots.data.snapshotTimes[1] },
	);
	expect(restore.status).toBe(200);
	expect(restore.data.preferences.displayAsFullWidth).toBe(false);

	const delWidget = await call(
		"DELETE",
		`/foundry-report/api/service/v0/${encodeURIComponent(createdRid)}/widget/${encodeURIComponent(addedWidgetId)}`,
	);
	expect(delWidget.status).toBe(200);
	expect(delWidget.data.deleted).toBe(true);

	const delReport = await call(
		"DELETE",
		`/foundry-report/api/service/v0/${encodeURIComponent(createdRid)}`,
	);
	expect(delReport.status).toBe(200);
	expect(delReport.data.deleted).toBe(true);
});
