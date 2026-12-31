import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";
import { flush, objectTypeDefs, resources } from "../lib/store";
import { modifyOntology } from "../lib/ontology-changes";

const call = async (method: string, path: string, body: unknown = {}) => {
	const url = new URL(path.startsWith("/ai-fde/api/") ? `http://localhost${path}` : `http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => body });
	if (!response) throw new Error(`unhandled: ${path}`);
	expect(response.status).toBeLessThan(300);
	return response.json();
};

test("register, query, update and delete live integrations", async () => {
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const source = crypto.randomUUID();
	const id = { sourceSystemId: source, collectionId: "vehicle", observationSpecId: "location" };
	const integration = { id, name: "Fleet tracking", configuration: { retentionDays: 14 } };
	const allocated = await call("PUT", "/integration/rid/preallocate");
	expect(allocated.rid).toContain("integration.");
	const registered = await call("POST", "/integrations/register", { integrations: [{ rid: allocated.rid, integration, destination: { namespace } }] });
	expect(registered.integrations[allocated.rid].name).toBe("Fleet tracking");
	const loaded = await call("PUT", "/v2/load/integrations", { namespace });
	expect(loaded.integrations[allocated.rid].configuration.retentionDays).toBe(14);
	expect((await call("PUT", "/v1/load/integrations", { namespace: "other" })).integrations).toEqual({});
	const resolved = await call("PUT", "/v2/resolve/rids", { integrationRids: [allocated.rid, "missing"] });
	expect(resolved.mapping[allocated.rid].integrations[0].geotimeLive.integration.id).toEqual(id);
	expect(resolved.invalid).toEqual(["missing"]);
	const byRid = await call("PUT", "/v1/load/integrations-for-integration-rids", { integrationRids: [allocated.rid] });
	expect(byRid.integrations[allocated.rid].name).toBe("Fleet tracking");
	const bySource = await call("PUT", "/v2/load/integrationsBySourceSystemIds", { sourceSystemIds: [source] });
	expect(bySource.integrations[allocated.rid].name).toBe("Fleet tracking");
	const namespaces = await call("PUT", "/v1/load/namespaces-for-integration-rids", { integrationRids: [allocated.rid] });
	expect(namespaces.namespaces[allocated.rid]).toBe(namespace);
	expect((await call("PUT", "/v1/resolve/rids", { integrationRids: [allocated.rid] })).mapping[allocated.rid]).toEqual(resolved.mapping[allocated.rid]);
	expect((await call("PUT", "/v1/load/integrationsBySourceSystemIds", { sourceSystemIds: [source] })).integrations[allocated.rid]).toEqual(integration);
	const series = await call("PUT", "/v1/resolve/gtsrs", { geotimeSeriesReferences: [{ id: "vehicle-1", integrationRid: allocated.rid }, { id: "vehicle-2", integrationRid: "missing" }] });
	expect(series.resolved[0].integration.name).toBe("Fleet tracking");
	expect(series.invalid).toHaveLength(1);
	const behavior = await call("PUT", "/namespace/behavior", { namespace });
	expect(behavior.behavior.integrationCount).toBe(1);
	expect((await call("PUT", "/namespace/behavior/batch", { namespaceRids: [namespace, "missing"] })).behaviors.missing.integrationCount).toBe(0);
	const updated = await call("POST", "/geotime/live/integrations/update", { updates: [{ destination: { namespace }, integration: { ...integration, name: "Fleet renamed" } }] });
	expect(updated.failures).toEqual([]);
	expect((await call("PUT", "/v1/load/integrations", { namespace })).integrations[allocated.rid].name).toBe("Fleet renamed");
	expect((await call("PUT", "/v1/geotime/live/integrations/update", { updates: [{ destination: { namespace }, integration }] })).failures).toEqual([]);
	expect((await call("PUT", "/v1/load/integrations", { namespace })).integrations[allocated.rid].name).toBe("Fleet tracking");
	const deleted = await call("PUT", "/v1/delete/integration", { integrationRid: allocated.rid });
	expect(deleted.live.type).toBe("success");
	expect((await call("PUT", "/v2/load/integrations", { namespace })).integrations).toEqual({});
	expect((await call("PUT", "/namespace/behavior", { namespace })).behavior.integrationCount).toBe(0);
	expect((await call("PUT", "/v1/geotime/live/integrations/update", { updates: [{ destination: { namespace }, integration }] })).failures[0].type).toBe("notFound");
});

test("register and retrieve observation schema by namespace", async () => {
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const id = `observations-${crypto.randomUUID()}`;
	const schema = { id, schema: { type: "observationSpec", observationSpec: { displayName: "Position", liveFields: [{ name: "latitude" }] } } };
	const result = await call("PUT", "/v1/geotime/live/schema/register", { schema, destination: { namespace, systemId: "local" }, originatingNamespace: namespace });
	expect(result.type).toBe("success");
	expect((await call("PUT", "/v1/load/schema", { schemaId: id, namespace })).schema).toEqual(schema);
	const listed = await call("PUT", "/v1/load/schemas-for-namespaces", { namespaceRids: [namespace] });
	expect(listed.schemas[namespace][id]).toEqual(schema);
	expect((await call("PUT", "/v1/load/schemas/all")).schemas[namespace][id]).toEqual(schema);
	expect((await call("PUT", "/v1/load/schemas-for-namespaces", { namespaceRids: ["missing"] })).schemas).toEqual({});
	const integration = { id: { sourceSystemId: "local", collectionId: "positions", observationSpecId: id }, name: "Positions" };
	const registered = await call("PUT", "/v1/integrations/register", { integrations: [{ integration, destination: { namespace } }] });
	const rid = Object.keys(registered.integrations)[0];
	expect((await call("PUT", "/v1/load/schemas-for-integration-rids", { integrationRids: [rid] })).schemas[namespace][id]).toEqual(schema);
	await call("PUT", "/v1/delete/integration", { integrationRid: rid });
});

test("live integrations page through a namespace with page tokens", async () => {
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const integrations = ["a", "b", "c"].map((collectionId) => ({ id: { sourceSystemId: "paging", collectionId, observationSpecId: "positions" }, name: `Collection ${collectionId}` }));
	const registered = await call("PUT", "/v1/integrations/register", { destination: { namespace }, integrations: integrations.map((integration) => ({ integration })) });
	const rids = Object.keys(registered.integrations);
	expect(rids).toHaveLength(3);
	const first = await call("PUT", "/v2/load/integrations", { namespace, pageToken: null, pageSize: 2 });
	expect(Object.keys(first.integrations)).toHaveLength(2);
	expect(first.nextPage).toBe("2");
	const second = await call("PUT", "/v2/load/integrations", { namespace, pageToken: first.nextPage, pageSize: 2 });
	expect(Object.keys(second.integrations)).toHaveLength(1);
	expect(second.nextPage).toBeNull();
	expect(new Set([...Object.keys(first.integrations), ...Object.keys(second.integrations)])).toEqual(new Set(rids));
	for (const rid of rids) await call("PUT", "/v1/delete/integration", { integrationRid: rid });
	expect((await call("PUT", "/v1/delete/integration", { integrationRid: rids[0] })).live.failure.type).toBe("notFound");
});

test("schema and integration validation depend on field values", async () => {
	const malformed = { id: "positions", schema: { type: "observationSpec", observationSpec: { liveFields: [null] } } };
	expect((await call("PUT", "/v1/geotime/live/schema/validate", { schema: malformed })).failure.type).toBe("invalidFieldName");
	const notArray = { id: "positions", schema: { type: "observationSpec", observationSpec: { liveFields: "latitude" } } };
	expect((await call("PUT", "/v1/geotime/live/schema/validate", { schema: notArray })).failure.type).toBe("generic");
	const schema = { id: "positions", schema: { type: "observationSpec", observationSpec: { liveFields: [{ name: "latitude" }, { name: "latitude" }] } } };
	expect((await call("PUT", "/v1/geotime/live/schema/validate", { schema })).failure.type).toBe("duplicateFieldNamesNotAllowed");
	const valid = { ...schema, schema: { ...schema.schema, observationSpec: { liveFields: [{ name: "latitude" }] } } };
	expect((await call("PUT", "/v1/geotime/live/schema/validate", { schema: valid })).type).toBe("success");
	const integration = { id: { sourceSystemId: "local", collectionId: "positions", observationSpecId: "positions" }, name: "Positions", retentionDays: 1 };
	expect((await call("PUT", "/integrations/validate", { integrations: [integration] })).valid).toBe(true);
	const invalid = await call("PUT", "/integrations/validate", { integrations: [{ ...integration, retentionDays: -1 }] });
	expect(invalid.valid).toBe(false);
	expect(invalid.failures[0].message).toContain("retentionDays");
});

test("destinations and interface validation use existing resource and ontology stores", async () => {
	const project = resources.find((resource) => resource.type === "compass-project");
	expect(project).toBeDefined();
	const destinations = await call("PUT", "/ai-fde/api/available-target-destinations", { namespaceRids: [project?.rid] });
	expect(destinations.destinations).toEqual([{ namespace: project?.rid, systemId: "local" }]);
	expect((await call("PUT", "/ai-fde/api/available-target-destinations", { namespaceRids: ["missing"] })).destinations).toEqual([]);
	const created = await modifyOntology({ interfaceTypesToCreate: { geo: { apiName: "GeoSeries", displayMetadata: { displayName: "Geo series" }, propertiesV3: [] } } });
	const interfaceRid = created.createdInterfaceTypes.geo;
	const valid = await call("PUT", "/integrations/interface-mappings/validate", { interfaceMappings: [{ interfaceTypeRid: interfaceRid, propertyMappings: [] }] });
	expect(valid.valid).toBe(true);
	const invalid = await call("PUT", "/integrations/interface-mappings/validate", { interfaceMappings: [{ interfaceTypeRid: "missing", propertyMappings: [] }] });
	expect(invalid.valid).toBe(false);
	expect(invalid.failures[0].index).toBe(0);
});

test("ontology mapping returns persisted integration properties in request order", async () => {
	const dataset = resources.find((resource) => resource.type === "dataset");
	if (!dataset) throw new Error("missing seed dataset");
	const objectType = { id: `geo-${crypto.randomUUID()}`, rid: `ri.ontology.main.object-type.${crypto.randomUUID()}`, datasetRid: dataset.rid, primaryKey: "id", titleProperty: null, displayName: "Geo test", pluralDisplayName: "Geo tests", properties: [{ name: "id", type: "STRING" }] };
	objectTypeDefs.push(objectType);
	await flush();
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const propertyMappings = [{ propertyTypeRid: `${objectType.rid}.example`, observationSchemaField: { type: "seriesId", seriesId: {} } }];
	const integration = { id: { sourceSystemId: "local", collectionId: "positions", observationSpecId: "positions" }, name: "Positions", interfaceMapping: { objectTypeRid: objectType.rid, propertyMappings } };
	const registration = await call("POST", "/integrations/register", { integrations: [{ integration, destination: { namespace } }] });
	const rid = Object.keys(registration.integrations)[0];
	const result = await call("PUT", "/ontology-mapping/object-types", { mappingRequests: [{ objectTypeRid: "missing" }, { objectTypeRid: objectType.rid }] });
	expect(result.mappings[0].failure.type).toBe("objectType");
	expect(result.mappings[1].success.mappings).toEqual([{ integrationRid: rid, propertyMappings }]);
	await call("PUT", "/v1/delete/integration", { integrationRid: rid });
	const deleted = await call("PUT", "/ontology-mapping/object-types", { mappingRequests: [{ objectTypeRid: objectType.rid }] });
	expect(deleted.mappings[0].success.mappings).toEqual([]);
	objectTypeDefs.splice(objectTypeDefs.indexOf(objectType), 1);
	await flush();
});
