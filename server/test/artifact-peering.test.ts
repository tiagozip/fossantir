import { expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import service from "../services/artifact-peering";
import configService from "../services/artifact-peering-config";
import { rootArtifacts } from "../services/artifact-service";

const callService = async (target: typeof service, path: string, data: unknown = {}, method = "PUT") => {
 const url = new URL(path, "http://localhost");
 const response = await target.handle({ path, url, method, req: new Request(url, {method}), body: async () => data });
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};
const call = async (path: string, data: unknown = {}, method = "PUT") => {
 const response = await callService(service, path, data, method);
 expect(response.status).toBe(200);
 return response.json();
};
const setup = async () => {
 const relationshipRid = `relationship-${crypto.randomUUID()}`;
 const id = `artifact-${crypto.randomUUID()}`;
 const blocked = `blocked-${crypto.randomUUID()}`;
 expect((await callService(configService, "/ai-fde/api/artifact-peer-config/set-artifact-peering-config", {relationshipRid, producers: [], config: { peeringTagsAllowlist: ["green","blue"], namespaces: { a: {peeringTagsAllowlist:["green"]}, b:{peeringTagsAllowlist:["blue"]} }, localServiceVersions:{media:"2.0"},remoteServiceVersions:{media:"1.0"} }})).status).toBe(200);
 expect((await callService(rootArtifacts, "/artifacts/api/artifact/store_many", {artifacts:[{id,type:"media",name:"tiny",posId:`pos-${id}`,nexusId:`nexus-${id}`},{id:blocked,type:"media",peerable:false}]},"POST")).status).toBe(204);
 return {relationshipRid,id,blocked,request:{relationshipRids:[relationshipRid],artifactIds:[id]}};
};

test("export and repeer enqueue existing peerable artifacts and expose scoped status, peers and clocks", async () => {
 const {relationshipRid,id,blocked,request} = await setup();
 expect(await call("/ai-fde/api/artifact-peer/filter-peerable-artifact-ids-v2",{artifactIds:[id,blocked,"missing"]})).toEqual([id]);
 expect(await call("/ai-fde/api/artifact-peer/get-nexus-ids-from-pos-ids",{posIds:[`pos-${id}`,"missing"]})).toEqual({[`pos-${id}`]:`nexus-${id}`});
 expect(await call("/ai-fde/api/artifact-peer/peers-v2",request)).toEqual({peers:{[id]:[]}});
 expect((await callService(service,"/ai-fde/api/artifact-peer/export-immediately",request)).status).toBe(204);
 const status = await call("/ai-fde/api/artifact-peer/get-statuses",request);
 expect(status.statuses[id][0]).toMatchObject({localRelationship:relationshipRid,lastExportStatus:"NOT_AVAILABLE",retryQueueStatus:"QUEUED",attempts:1,localClock:1});
 expect(await call("/ai-fde/api/artifact-peer/get-statuses-v2",request)).toEqual(status);
 expect(await call("/ai-fde/api/artifact-peer/get-statuses-v2",{...request,relationshipRids:["other"]})).toEqual({statuses:{}});
 expect(await call("/ai-fde/api/artifact-peer/peers-v2",request)).toEqual({peers:{[id]:[relationshipRid]}});
 expect((await callService(service,"/ai-fde/api/artifact-peer/repeer-artifacts",request)).status).toBe(204);
 const comparisons = {comparisons:{[id]:{localRelationship:relationshipRid,localClock:2,remoteClock:0,comparison:"LOCAL_AHEAD"}}};
 expect(await call("/ai-fde/api/artifact-peer/get-clock-comparisons",request)).toEqual(comparisons);
 expect(await call("/ai-fde/api/artifact-peer/get-clock-comparisons-v2",request)).toEqual(comparisons);
 for(const path of ["/ai-fde/api/artifact-peer/get-artifact-retry-queue-statuses","/ai-fde/api/artifact-peer/get-artifact-retry-queue-statuses-bulk","/ai-fde/api/artifact-peer/get-artifact-retry-queue-statuses-bulk-v2"]) {
  expect((await call(path,request)).statuses[id][0]).toMatchObject({status:"QUEUED",attempts:2});
  expect(await call(path,{...request,artifactIds:["missing"]})).toEqual({statuses:{}});
 }
 const key = JSON.stringify([relationshipRid,id]);
 expect((await kvGet<{attempts:number}>(service.name,key))?.attempts).toBe(2);
 for(const data of [{...request,artifactIds:["missing"]},{...request,relationshipRids:["missing"]},{...request,artifactIds:[blocked]}]) expect((await callService(service,"/ai-fde/api/artifact-peer/export-immediately",data)).status).toBeGreaterThanOrEqual(400);
 expect((await kvGet<{attempts:number}>(service.name,key))?.attempts).toBe(2);
});

test("quarantine retries release only quarantined records, preserving artifact clocks", async () => {
 const {id,relationshipRid,request} = await setup();
 expect((await callService(service,"/ai-fde/api/artifact-peer/export-immediately",request)).status).toBe(204);
 const key = JSON.stringify([relationshipRid,id]);
 for(const path of ["/ai-fde/api/artifact-peer/retry-quarantined-artifacts","/ai-fde/api/artifact-peer/retry-quarantined-artifacts-v2"]) {
  const old = await kvGet<Record<string,unknown>>(service.name,key);
  await kvSet(service.name,key,{...old,retryQueueStatus:"QUARANTINED"});
  expect((await callService(service,path,request)).status).toBe(204);
  const next = await kvGet<Record<string,unknown>>(service.name,key);
  expect(next).toMatchObject({retryQueueStatus:"QUEUED",localClock:1,attempts:Number(old?.attempts)+1});
  expect((await callService(service,path,request)).status).toBe(204);
  expect(await kvGet(service.name,key)).toEqual(next);
 }
});

test("status listing filters actual imports and pages deterministically", async () => {
 const {id,relationshipRid,request} = await setup();
 const second = `${id}-second`;
 for(const artifactId of [id,second]) await kvSet(service.name,JSON.stringify([relationshipRid,artifactId]),{artifactId,localRelationship:relationshipRid,lastExportStatus:"NOT_AVAILABLE",lastImportStatus:"SUCCESSFUL",lastImport:"2026-11-01T00:00:00Z",localClock:1,remoteClock:1,retryQueueStatus:"IDLE",attempts:1});
 const first = await call("/ai-fde/api/artifact-peer/list-statuses",{relationshipRids:[relationshipRid],recordType:"LAST_IMPORT",statuses:["SUCCESSFUL"],limit:1});
 expect(Object.keys(first.statuses)).toEqual([id]);
 expect(first.statuses[id][0].lastImportStatus).toBe("SUCCESSFUL");
 expect(first.pagingToken).toBe("1");
 const page = await call("/ai-fde/api/artifact-peer/list-statuses",{relationshipRids:[relationshipRid],recordType:"LAST_IMPORT",statuses:["SUCCESSFUL"],limit:1,pagingToken:first.pagingToken});
 expect(Object.keys(page.statuses)).toEqual([second]);
 expect(page.pagingToken).toBeUndefined();
 expect(await call("/ai-fde/api/artifact-peer/list-statuses",{...request,recordType:"LAST_IMPORT",statuses:["FAILED_UNKNOWN"]})).toEqual({statuses:{}});
 expect((await callService(service,"/ai-fde/api/artifact-peer/list-statuses",{limit:-1})).status).toBe(400);
 expect((await call("/ai-fde/api/artifact-peer/get-clock-comparisons-v2",request)).comparisons[id].comparison).toBe("EQUAL");
});

test("allowlists and versions read peering configuration with relationship and namespace isolation", async () => {
 const {request} = await setup();
 for(const path of ["/ai-fde/api/artifact-peer/get-peering-tags-allowlist-v2","/ai-fde/api/artifact-peer/get-peering-tags-allowlist-v3","/ai-fde/api/artifact-peer/get-service-config-peering-tags-allowlist"]) {
  expect(await call(path,request)).toEqual(["blue","green"]);
  expect(await call(path,{relationshipRids:["missing"]})).toEqual([]);
 }
 for(const path of ["/ai-fde/api/artifact-peer/get-peering-tags-allowlist-for-namespace","/ai-fde/api/artifact-peer/get-peering-tags-allowlist-for-namespace-v2"]) {
  expect(await call(path,{...request,namespaceRid:"a"})).toEqual(["green"]);
  expect(await call(path,{...request,namespaceRid:"b"})).toEqual(["blue"]);
  expect(await call(path,{...request,namespaceRid:"missing"})).toEqual([]);
 }
 expect(await call("/ai-fde/api/artifact-peer/get-local-service-versions-for-relationships",request)).toEqual({[request.relationshipRids[0]]:{media:"2.0"}});
 expect(await call("/ai-fde/api/artifact-peer/get-remote-service-versions-for-relationships",request)).toEqual({[request.relationshipRids[0]]:{media:"1.0"}});
});

test("media options use existing artifact service settings", async () => {
 for(const mediaExportOptions of [{includeVideo:true,maximumBytes:20},{includeVideo:false,maximumBytes:10}]) {
  await kvSet("artifact-service","settings",{mediaExportOptions});
  expect(await call("/ai-fde/api/artifact-peer/media-export-options",{},"GET")).toEqual(mediaExportOptions);
  expect(await call("/ai-fde/api/artifact-peer/media-export-options-v2",{},"GET")).toEqual(mediaExportOptions);
 }
 expect((await callService(service,"/ai-fde/api/artifact-peer/nonsense",{})).status).toBe(404);
});
