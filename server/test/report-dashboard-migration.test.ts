import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { createRef, getRef } from "../lib/contour-paths";
import type { Service } from "../router";
import aiFde from "../services/ai-fde";
import contour from "../services/contour";
import report from "../services/report";

const call = async (service: Service, path: string, method = "GET", input?: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await service.handle({ req, url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};
const data = async (service: Service, path: string, method = "GET", input?: unknown) => {
	const response = await call(service, path, method, input);
	expect(response.status).toBe(200);
	return response.json();
};

test("migrating a report creates a persisted contour dashboard with isolated refs and parameter overrides", async () => {
	const folderRid = "ri.compass.main.folder.home";
	const source = await data(report, "/service/v0/create", "POST", { name: "Migration source", parentFolderId: folderRid });
	const ref = createRef("source path", { boardType: "table", boardState: { datasetRid: "tiny-dataset" }, boardViewState: null, parameters: [], shouldCheckpoint: false });
	const analysis = await data(contour, `/analyses/create-analysis-with-ref?name=Source&parentFolderId=${folderRid}`, "POST", { refId: ref.id });
	const originalRid = analysis.id.rid;
	const dashboard = { title: { type: "v0", v0: { value: "Converted report" } }, layout: { rows: [] }, version: 0, textCells: { text: { v0: { id: "text", blocks: [{ text: "Report content" }] }, type: "v0" } }, boardCells: { chart: { id: "chart", refRid: "placeholder" } }, versionedLayout: { type: "v1", v1: { tabOrder: ["tab"], tabs: { tab: { rows: [{ type: "textRow", textRow: { ids: ["text"] } }] } } } } };
	const input = { reportRid: source.rid, dashboard, contourWidgets: { chart: { analysisRid: originalRid, refRid: ref.id.rid } }, migrationStrategyDetails: { type: "createAnalysisFromReport", createAnalysisFromReport: { folderRid, analysisName: "Converted" } }, parameterOverrides: { period: { displayName: "Period", type: "STRING", value: "current" } }, textCellMedia: {} };
	const migrated = await data(aiFde, "/report-to-dashboard/migrate-from-reports", "POST", input);
	const result = await data(contour, `/analyses/${migrated.analysisRid}`);
	expect(result.name).toBe("Converted");
	expect(result.defaultAnalysisView).toBe("DASHBOARD");
	expect(result.parameters).toEqual([{ id: { id: "period" }, displayName: "Period", type: "STRING", value: "current" }]);
	const session = await data(contour, `/dashboard/${migrated.analysisRid}/session/test`);
	expect(session.dashboard.textCells).toEqual(dashboard.textCells);
	expect(session.dashboard.versionedLayout).toEqual(dashboard.versionedLayout);
	const copiedRef = session.dashboard.boardCells.chart.refRid;
	expect(copiedRef).not.toBe(ref.id.rid);
	expect(getRef(copiedRef)?.nodes).toEqual(ref.nodes);
	expect((await data(contour, `/analyses/${originalRid}`)).refs).toEqual([ref.id]);
	const persisted = await kvGet<{ analyses: Array<{ id: { rid: string }; name: string }>; dashboards: Array<[string, unknown]> }>("contour", "state");
	expect(persisted?.analyses.find((entry) => entry.id.rid === migrated.analysisRid)?.name).toBe("Converted");
	expect(persisted?.dashboards.find(([rid]) => rid === migrated.analysisRid)?.[1]).toEqual(session.dashboard);
	const invalid = await call(aiFde, "/report-to-dashboard/migrate-from-reports", "POST", { ...input, contourWidgets: { chart: { analysisRid: originalRid, refRid: "missing" } } });
	expect(invalid.status).toBe(404);
	expect((await data(report, `/service/v1/${source.rid}`)).title).toBe("Migration source");
});
