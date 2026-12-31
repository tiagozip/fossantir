import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { state } from "../lib/compass-state";
import { org, principals, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });
const call = async (path: string, input: unknown, base = "/monocle/api") => {
 const url = new URL(`http://localhost${base}${path}`);
 const response = await dispatch(new Request(url, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(input)}), url, url.pathname);
 expect(response?.status).toBe(200);
 return response?.json();
};
test("permissions derive access, markings and nonmutating proposed grants from shared stores", async () => {
 const userId = `permissions-${crypto.randomUUID()}`;
 principals.push({id: userId, type: "user", username: userId, displayName: userId, email: "permissions@example.com"});
 const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const orgMarkingId = org.rid.split(".").pop() ?? "";
 resources.push({rid, type: "dataset", name: "Permission test", parent: null, createdBy: "someone-else", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), markings: ["restricted", orgMarkingId]});
 state.roleGrants[rid] = [{role: "compass:view", principal: {type: "USER", id: userId}}];
 const previous = await kvGet<Record<string, unknown>>("multipass-markings", "state");
 const previousSeries = await kvGet<Record<string, unknown>>("time-series-catalog", "series");
 await kvSet("time-series-catalog", "series", {...previousSeries, "stored-series": {node: {raw: {datasetRid: rid}}, createdBy: "someone-else"}});
 await kvSet("multipass-markings", "state", {categories: [{id: "category", displayName: "Category", categoryType: "CONJUNCTIVE", isDeleted: false}], markings: [{id: "restricted", displayName: "Restricted", categoryId: "category", isDeleted: false, access: ["78cdaabc-5f0d-49d8-a4c1-5251f635f027"]}, {id: "extra", displayName: "Extra", categoryId: "category", isDeleted: false, access: []}]});
 try {
  const input = {rids: [rid], userIdToImpersonate: userId};
  expect((await call("/permissions/containers", input)).permissions[rid]).toBe("VIEW");
  expect((await call("/permissions/data", input)).permissions[rid]).toBe("NONE");
  await kvSet("multipass-markings", "state", {categories: [{id: "category", displayName: "Category", categoryType: "CONJUNCTIVE", isDeleted: false}], markings: [{id: "restricted", displayName: "Restricted", categoryId: "category", isDeleted: false, access: ["78cdaabc-5f0d-49d8-a4c1-5251f635f027", userId]}, {id: "extra", displayName: "Extra", categoryId: "category", isDeleted: false, access: []}]});
  expect((await call("/permissions/data", input)).permissions[rid]).toBe("VIEW");
  expect((await call("/permissions/markings", {resources: [rid]})).markingsSummaries[rid].conjunctive).toEqual(["restricted"]);
  const changed = await call("/permissions/markings-with-changes", {resources: [rid], changes: {[rid]: [{type: "removeMarkings", removeMarkings: {markingIds: ["restricted"]}}, {type: "addMarkings", addMarkings: {markingIds: ["extra"]}}]}});
  expect(changed.markingsSummaries[rid].conjunctive).toEqual(["extra"]);
  expect(resources.find(resource => resource.rid === rid)?.markings).toEqual(["restricted", orgMarkingId]);
  const changes = {[rid]: {roleGrants: [{role: "compass:edit", principal: {type: "USER", id: userId}}]}};
  expect((await call("/permissions/containers", {...input, changes})).permissions[rid]).toBe("VIEW");
  expect((await call("/permissions/data", {...input, changes})).permissions[rid]).toBe("VIEW");
  const operations = await call("/permissions/operations-with-changes", {...input, changes, operations: ["compass:edit", "compass:view"]});
  expect(operations.resourceToOperationsMap[rid]).toContain("compass:edit");
  expect(state.roleGrants[rid][0].role).toBe("compass:view");
  const shared = await call("/permissions/operations-with-changes/shared", {...input, changes, operations: ["compass:edit", "compass:view"]});
  expect(shared.operations).toContain("compass:edit");
  const unknownRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
  expect((await call("/permissions/containers", {...input, rids: [rid, unknownRid]})).permissions).toEqual({[rid]: "VIEW", [unknownRid]: "NOT_APPLICABLE"});
  expect((await call("/permissions/data", {...input, rids: [rid, unknownRid]})).permissions).toEqual({[rid]: "VIEW", [unknownRid]: "NOT_APPLICABLE"});
  const sharedWithMissing = await call("/permissions/operations-with-changes/shared", {...input, rids: [rid, unknownRid], changes, operations: ["compass:edit", "compass:view"]});
  expect(sharedWithMissing.operations).toEqual([]);
  const series = await call("/v1/permissions/batch/permissions", {seriesIds: [rid, "unknown-series"]});
  expect(series.permissions).toEqual({[rid]: true, "unknown-series": false});
  const codexSeries = await call("/v1/permissions/batch/permissions", [{datasetSeries: {seriesId: "series-1", datasetRid: rid}}, {datasetSeries: {seriesId: "series-2", datasetRid: "ri.foundry.main.dataset.missing"}}], "/codex-hub/api");
  expect(codexSeries.permissions).toEqual({"series-1": true, "series-2": false});
  const stored = await call("/v1/permissions/batch/permissions", [{seriesId: "stored-series", datasetRid: "ri.foundry.main.dataset.missing"}], "/codex-hub/api");
  expect(stored.responses[0]).toMatchObject({seriesId: "stored-series", hasPermission: true, canEdit: true});
  await kvSet("time-series-catalog", "series", {...previousSeries});
  const removed = await call("/v1/permissions/batch/permissions", [{seriesId: "stored-series"}], "/codex-hub/api");
  expect(removed.responses[0]).toMatchObject({seriesId: "stored-series", hasPermission: false, canEdit: false});
  const noChange = await call("/permissions/operations-with-changes", {...input, operations: ["compass:edit", "compass:view"]});
  expect(noChange.resourceToOperationsMap[rid]).not.toContain("compass:edit");
 } finally {
  await kvSet("multipass-markings", "state", previous ?? {categories: [], markings: []});
  await kvSet("time-series-catalog", "series", previousSeries ?? {});
  delete state.roleGrants[rid];
  const resourceIndex = resources.findIndex(resource => resource.rid === rid);
  if (resourceIndex >= 0) resources.splice(resourceIndex, 1);
  const principalIndex = principals.findIndex(principal => principal.id === userId);
  if (principalIndex >= 0) principals.splice(principalIndex, 1);
 }
});
