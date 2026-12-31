import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { now, resources, schemas } from "../lib/store";
import { dispatch, loadServices } from "../router";

beforeAll(async () => { await loadServices(); });

test("bootstrap validates source columns and saves a backing pipeline version", async () => {
 const datasetRid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
 const syncRid = `ri.time-series-catalog.main.sync.${crypto.randomUUID()}`;
 resources.push({rid: datasetRid, name: "Measurements", type: "dataset", parent: null, createdBy: "test", createdAt: now(), updatedAt: now()});
 schemas.push({datasetRid, branchId: "master", fields: [{name: "sensor", type: "STRING", nullable: false}, {name: "reading", type: "DOUBLE", nullable: false}, {name: "time", type: "TIMESTAMP", nullable: false}]});
 await kvSet("time-series-sync", "state", {syncs: {[syncRid]: {id: syncRid}}, runs: {}});
 const input = {datasetRid, syncRid, seriesIdColumn: "sensor", valueColumn: "reading", timeColumn: "time", newObjectTypeName: "Measurements", newObjectTypeId: "measurements", ontologyRid: "ri.ontology.main.ontology.demo"};
 const call = (body: unknown) => {
  const url = new URL("http://localhost/ai-fde/api/bootstrap-pipeline/time-series-backing-object");
  return dispatch(new Request(url, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)}), url, url.pathname);
 };
 expect((await call({...input, valueColumn: "missing"}))?.status).toBe(400);
 const response = await call(input);
 expect(response?.status).toBe(200);
 const {pipelineRid, sandboxId, sandboxVersionId} = await response?.json();
 const saved = await kvGet<{pipelines: Record<string, {sandboxes: {id: string; head: string}[]}>; snapshots: Record<string, {snapshot: {timeSeriesBackingObject: unknown; transforms: unknown[]; targets: unknown[]}}> }>("eddie", "pipeline-state");
 expect(saved?.pipelines[pipelineRid].sandboxes[0]).toMatchObject({id: sandboxId, head: sandboxVersionId});
 const graph = saved?.snapshots[sandboxVersionId].snapshot;
 expect(graph?.timeSeriesBackingObject).toEqual(input);
 expect(graph?.transforms[0]).toMatchObject({transformId: "project", arguments: {dataset: {dataset: {rid: datasetRid}}}});
 expect(graph?.targets[0]).toMatchObject({target: {dataset: {relativePathToCreateAt: "measurements"}}});
 const check = new URL("http://localhost/eddie/api/instantiated-transforms/check-buildable-compacted");
 const validated = await dispatch(new Request(check, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({pipeline: graph})}), check, check.pathname);
 expect((await validated?.json()).result.type).toBe("success");
});
