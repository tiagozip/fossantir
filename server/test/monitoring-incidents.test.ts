import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (method: string, path: string, payload?: unknown) => {
 const url = new URL(`http://localhost/data-health/api${path}`);
 const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: payload === undefined ? undefined : JSON.stringify(payload) });
 const response = await dispatch(req, url, url.pathname);
 expect(response).toBeDefined();
 return response as Response;
};

test("monitoring incidents track root causes, associations, closure and view-specific search", async () => {
 const view = `view-${crypto.randomUUID()}`;
 const base = `/monitoring/incidents/monitoring-view/${view}`;
 const categoryPath = `/monitoring/incidents/monitoring-view/${view}/root-cause-category`;
 const category = await (await call("POST", categoryPath, { name: "Source outage" })).json();
 expect(await (await call("GET", `/monitoring/incidents/monitoring-view/${view}/root-cause-categories`)).json()).toEqual([category]);
 expect((await call("POST", `/monitoring/incidents/monitoring-view/${view}/root-cause-category/${category.id}`, { name: "Source delayed" })).status).toBe(200);
 expect((await (await call("GET", `${base}/root-cause-categories`)).json())[0].name).toBe("Source delayed");
 const opened = await (await call("POST", `/monitoring/incidents/monitoring-view/${view}/open-incident`, { title: "Source behind", description: "hourly job", severity: "HIGH", affectedHealthChecks: ["check-1"], affectedResources: { rule: [{ target: { rid: "dataset-1", type: "DATASET" }, scopeSpecifiers: [{ key: "BRANCH_ID", value: "master" }] }] }, rootCauseCategoryIds: [category.id] })).json();
 expect(opened.rootCauseCategories[0].name).toBe("Source delayed");
 expect((await (await call("POST", "/monitoring/incidents/monitoring-view/other/search", {})).json()).values).toEqual([]);
 expect((await call("POST", `${base}/open-incident`, { title: "Unknown category", rootCauseCategoryIds: ["missing"] })).status).toBe(400);
 const incident = `/monitoring/incidents/${opened.rid}`;
 const malformedScope = { rule: [{ target: { rid: "dataset-1", type: "DATASET" }, scopeSpecifiers: {} }] };
 expect((await call("PUT", incident, { affectedResourcesToAdd: malformedScope })).status).toBe(400);
 expect((await call("PUT", incident, { automaticClosureEnabled: "true" })).status).toBe(400);
 expect((await (await call("POST", `/monitoring/incidents/monitoring-view/${view}/incidents`, {})).json()).values.map((item: { rid: string }) => item.rid)).toEqual([opened.rid]);
 expect((await (await call("POST", `/monitoring/incidents/monitoring-view/${view}/search`, { query: "SOURCE" })).json()).values).toHaveLength(1);
 expect((await (await call("POST", `${base}/search`, { query: "unknown" })).json()).values).toHaveLength(0);
 expect((await (await call("POST", `/monitoring/incidents/monitoring-view/${view}/searchByHybridReportKey`, { healthCheckRid: "check-1" })).json()).values).toHaveLength(1);
 expect((await (await call("POST", `${base}/searchByHybridReportKey`, { resourceRid: "dataset-1", monitorRuleRid: "rule" })).json()).values).toHaveLength(1);
 expect((await (await call("POST", `${base}/searchByHybridReportKey`, { healthCheckRid: "check-1", resourceRid: "missing", monitorRuleRid: "rule" })).json()).values).toEqual([]);
 expect((await (await call("POST", `${base}/searchByHybridReportKey`, { healthCheckRid: "check-1", resourceRid: "dataset-1", monitorRuleRid: "rule" })).json()).values).toHaveLength(1);
 expect((await (await call("POST", `${base}/searchByHybridReportKey`, { healthCheckRid: "check-1", resourceRid: "dataset-1" })).json()).values).toEqual([]);
 expect((await (await call("POST", `${base}/searchByHybridReportKey`, { resourceRid: "dataset-1", monitorRuleRid: "toString" })).json()).values).toEqual([]);
 const updated = await (await call("PUT", incident, { title: "Source recovered", affectedHealthChecksToRemove: ["check-1"], affectedHealthChecksToAdd: ["check-2"] })).json();
 expect(updated.affectedHealthChecks).toEqual(["check-2"]);
 expect((await (await call("POST", `${base}/search`, { incidentRids: [opened.rid] })).json()).values[0].title).toBe("Source recovered");
 expect((await (await call("POST", `${base}/search`, { severities: ["LOW"] })).json()).values).toEqual([]);
 expect((await (await call("POST", `${base}/searchByHybridReportKey`, { healthCheckRid: "check-1" })).json()).values).toHaveLength(0);
 expect((await (await call("PUT", `/monitoring/incidents/${opened.rid}/close`)).json()).closedAt).not.toBeNull();
 expect((await (await call("POST", `${base}/incidents`, {})).json()).values).toHaveLength(0);
 expect((await (await call("POST", `${base}/search`, { isOpen: false })).json()).values).toHaveLength(1);
 expect((await (await call("PUT", `/monitoring/incidents/${opened.rid}/reopen`)).json()).closedAt).toBeNull();
 expect((await call("DELETE", `/monitoring/incidents/monitoring-view/${view}/root-cause-category/${category.id}`)).status).toBe(204);
 expect((await (await call("POST", `${base}/search`, {})).json()).values[0].rootCauseCategories).toEqual([]);
 const missingCategory = await call("DELETE", `${categoryPath}/${category.id}`);
 expect(missingCategory.status).toBe(404);
 expect((await missingCategory.json()).errorName).toBe("MonitoringIncidentsService:RootCauseCategoryNotFound");
 expect((await call("DELETE", incident)).status).toBe(204);
 const missingIncident = await call("PUT", `${incident}/reopen`);
 expect(missingIncident.status).toBe(404);
 expect((await missingIncident.json()).errorName).toBe("MonitoringIncidentsService:MonitoringIncidentNotFound");
 expect((await (await call("POST", `${base}/search`, {})).json()).values).toHaveLength(0);
});
