import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { findRecord } from "../lib/dataset-records";
import series from "../services/derived-series";
import catalog from "../services/series-catalog";
import quiver from "../services/quiver";
import type { Service } from "../router";

const derivedPaths: Record<string, string> = {
 "/create": "/ai-fde/api/derived-series/create",
 "/update": "/ai-fde/api/derived-series/update",
 "/status": "/ai-fde/api/derived-series/status",
 "/write-to-ontology": "/ai-fde/api/derived-series/write-to-ontology",
 "/delete-from-ontology": "/ai-fde/api/derived-series/delete-from-ontology",
};

const call = async (service: Service, suffix: string, payload?: unknown, method = "POST") => {
 const path = service === series ? derivedPaths[suffix] : `${service.prefix}${suffix}`;
 const url = new URL(`http://localhost${path}`);
 const response = await service.handle({req: new Request(url, {method}), url, path, method, body: async () => payload});
 if (!response) throw new Error(`unhandled ${path}`);
 return response;
};

test("derived series reuse versioned Quiver artifacts and publish catalog registrations", async () => {
 const firstValue = {type: "derivedSeriesArtifactValue", derivedSeriesArtifactValue: {documentation: "first", codexTemplatePointer: {templateRid: "template", templateVersion: "1"}}};
 const created = await (await call(series, "/create", {name: `derived-${crypto.randomUUID()}`, value: firstValue})).json();
 const rid = created.derivedSeriesArtifactRid;
 expect(typeof rid).toBe("string");
 expect((await (await call(quiver, `/artifacts/v1/${rid}`, undefined, "GET")).json()).artifact.value).toEqual(firstValue);
 expect((await (await call(series, "/status", {derivedSeriesArtifactRid: rid})).json()).status).toBe("UNKNOWN");
 const secondValue = {...firstValue, derivedSeriesArtifactValue: {...firstValue.derivedSeriesArtifactValue, documentation: "second"}};
 expect((await (await call(series, "/update", {derivedSeriesArtifactRid: rid, value: secondValue})).json()).version).toBe("2");
 expect((await (await call(quiver, `/artifacts/v1/${rid}`, undefined, "GET")).json()).artifact.value).toEqual(secondValue);
 await call(catalog, "/derived", {derivedSeriesId: rid, node: {type: "constant", value: 4}});
 expect((await (await call(series, "/status", {derivedSeriesArtifactRid: rid})).json()).status).toBe("LIVE");
 await call(catalog, "/derived/batch-delete", [rid]);
 expect((await call(series, "/write-to-ontology", {derivedSeriesArtifactRid: rid, ontologyRequest: {type: "writeToSensorObjectTypeRequest"}})).status).toBe(400);
 expect((await call(series, "/delete-from-ontology", {derivedSeriesArtifactRid: rid})).status).toBe(400);
 expect((await (await call(series, "/status", {derivedSeriesArtifactRid: rid})).json()).status).toBe("UNKNOWN");
 expect((await call(series, "/status", {derivedSeriesArtifactRid: "missing"})).status).toBe(404);
 expect((await call(series, "/create", {})).status).toBe(400);
});

test("single derived series write, update and delete actual sensor objects through actions", async () => {
 const value = {type: "singleDerivedSeriesArtifactValue", singleDerivedSeriesArtifactValue: {
  boundObjectTypeRid: "ri.ontology.main.object-type.airports",
  versionedCodexTemplate: {templateRid: "template", templateVersion: "1"},
  boundObjectOntologyInfo: {type: "sensorObjectType", sensorObjectType: {propertyValueMap: {
   "ri.ontology.main.property.airports.city": {type: "stringValue", stringValue: "Derived sensor"},
  }}},
 }};
 const created = await (await call(series, "/create", {name: "single sensor", value})).json();
 const rid = created.derivedSeriesArtifactRid;
 const write = {derivedSeriesArtifactRid: rid, ontologyRequest: {type: "writeToSensorObjectTypeRequest", writeToSensorObjectTypeRequest: {
  addObjectActionTypeRid: "ri.actions.main.action-type.create-airports",
  modifyObjectActionTypeRid: "ri.actions.main.action-type.modify-airports",
 }}};
 const response = await call(series, "/write-to-ontology", write);
 expect(response.status, await response.text()).toBe(204);
 const catalogState = await kvGet<{derived: Record<string, {sensorPrimaryKey: string}>}>("time-series-catalog", "catalog");
 const pk = catalogState?.derived[rid].sensorPrimaryKey;
 if (!pk) throw new Error("sensor registration was not persisted");
 const row = () => findRecord("ri.foundry.main.dataset.airports", "code", pk);
 expect((await row())?.city).toBe("Derived sensor");
 const initialStatus = await (await call(series, "/status", {derivedSeriesArtifactRid: rid})).json();
 expect(initialStatus.status).toBe("LIVE");
 expect(initialStatus.singleDerivedSensorOntologyStatus.type).toBe("upToDateObject");
 value.singleDerivedSeriesArtifactValue.boundObjectOntologyInfo.sensorObjectType.propertyValueMap["ri.ontology.main.property.airports.city"].stringValue = "Updated sensor";
 expect((await call(series, "/update", {derivedSeriesArtifactRid: rid, value})).status).toBe(200);
 expect((await (await call(series, "/status", {derivedSeriesArtifactRid: rid})).json()).singleDerivedSensorOntologyStatus.type).toBe("sensorObjectOutOfDate");
 expect((await call(series, "/write-to-ontology", write)).status).toBe(204);
 expect((await row())?.city).toBe("Updated sensor");
 expect((await call(series, "/delete-from-ontology", {derivedSeriesArtifactRid: rid, ontologyRequest: {type: "deleteSensorObjectsRequest", deleteSensorObjectsRequest: {deleteObjectActionTypeRid: "ri.actions.main.action-type.delete-airports"}}})).status).toBe(204);
 expect(await row()).toBeUndefined();
 const deletedStatus = await (await call(series, "/status", {derivedSeriesArtifactRid: rid})).json();
 expect(deletedStatus.status).toBe("UNKNOWN");
 expect(deletedStatus.type).toBe("emptyOntologyStatus");
});
