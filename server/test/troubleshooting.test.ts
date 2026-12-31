import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const req = new Request(url, { method, body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response;
};

test("troubleshooting derives target, monitor, group and view reports from health state", async () => {
	const datasetRid = "ri.foundry.main.dataset.flights";
	const view = await (await call("POST", "/monitoring/v2/views", { name: "troubleshooting", parentFolderRid: "ri.compass.main.folder.proj-demo", checks: [] })).json();
	const rulesPath = `/monitoring/v2/monitoring-view/${view.monitoringViewRid}/rules`;
	const created = await (await call("PUT", rulesPath, { requests: [{ monitorName: "row count", templateRid: "ri.data-health.main.monitor-template.dataset-row-count", templateVersion: 1, targetType: "DATASET", scope: { include: { base: { singleTargetScope: { target: { rid: datasetRid } } } }, scopeSpecifiers: [{ key: "BRANCH_ID", value: "master" }] }, condition: { condition: { comparator: "GREATER_THAN", thresholds: { HIGH: { double: 0 } } } } }] })).json();
	const monitorRid = created.monitorRules[0].rid;
	const checkRid = `ri.data-health.main.check.rowCount.${monitorRid.split(".").at(-1)}.${datasetRid}.master`;
	const group = await (await call("POST", "/checkgroups", { checkGroupName: "troubleshooting group", description: "" })).json();
	await call("POST", `/checkgroups/${group.rid}/add`, { checkRids: [checkRid] });
	const target = await (await call("POST", `/monitoring/troubleshooting/statuses/${datasetRid}`)).json();
	expect(target.statusReports[0].targetRid).toBe(datasetRid);
	expect(target.statusReports.map((report: { monitorRid: string }) => report.monitorRid)).toContain(monitorRid);
	const byGroup = await (await call("POST", `/monitoring/troubleshooting/check-group/${group.rid}/reports`, {})).json();
	expect(byGroup.reports.map((report: { check: { checkRid: string } }) => report.check.checkRid)).toContain(checkRid);
	const byView = await (await call("POST", `/monitoring/troubleshooting/view/${view.monitoringViewRid}/reports`, {})).json();
	expect(byView.reports[0].monitorRid).toBe(monitorRid);
	const aggregated = await (await call("POST", `/monitoring/troubleshooting/statuses/aggregated/${view.monitoringViewRid}`, {})).json();
	expect(aggregated.statusReports.map((report: { monitorRid: string }) => report.monitorRid)).toEqual([monitorRid]);
	expect(aggregated.statusCounts.passing + aggregated.statusCounts.firing).toBe(aggregated.total);
	const targetHistory = await (await call("POST", "/monitoring/troubleshooting/status/history", { targetRid: datasetRid })).json();
	expect(targetHistory.statusReports[0].targetRid).toBe(datasetRid);
	const monitorHistory = await (await call("POST", "/monitoring/troubleshooting/status/history-for-monitor", { monitorRid })).json();
	expect(monitorHistory.statusReports[0].monitorRid).toBe(monitorRid);
	await call("POST", "/evaluate", { checkRids: [checkRid] });
	const afterEvaluation = await (await call("POST", "/monitoring/troubleshooting/status/history-for-monitor", { monitorRid })).json();
	expect(afterEvaluation.total).toBeGreaterThan(monitorHistory.total);
	const firstPage = await (await call("POST", "/monitoring/troubleshooting/status/history-for-monitor", { monitorRid, pageSize: 1 })).json();
	expect(firstPage.statusReports).toHaveLength(1);
	expect(firstPage.nextPageToken).toBe("1");
	const secondPage = await (await call("POST", "/monitoring/troubleshooting/status/history-for-monitor", { monitorRid, pageSize: 1, pageToken: firstPage.nextPageToken })).json();
	expect(secondPage.statusReports).toEqual(afterEvaluation.statusReports.slice(1, 2));
	const future = await (await call("POST", "/monitoring/troubleshooting/status/history", { targetRid: datasetRid, startTime: "2999-01-01T00:00:00Z" })).json();
	expect(future.statusReports).toEqual([]);
	expect(future.total).toBe(0);
	const unrelated = await (await call("POST", "/monitoring/troubleshooting/status/history-for-monitor", { monitorRid: "unknown" })).json();
	expect(unrelated.total).toBe(0);
	const otherTarget = await (await call("POST", "/monitoring/troubleshooting/status/history", { targetRid: "unknown" })).json();
	expect(otherTarget.statusReports).toEqual([]);
});
