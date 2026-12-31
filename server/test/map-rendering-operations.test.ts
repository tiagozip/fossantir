import { expect, test } from "bun:test";
import { modifyOntology } from "../lib/ontology-changes";
import service from "../services/map-rendering-service";
import { allObjectTypes } from "../services/ontology-metadata";

const call = async (path: string, body: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path: url.pathname, method: "PUT", body: async () => body });
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("map rendering searches and compatibility use ontology and function definitions", async () => {
	const object = allObjectTypes()[0];
	expect(object).toBeDefined();
	const interfaceName = `MapOperation${crypto.randomUUID().replaceAll("-", "")}`;
	const result = await modifyOntology({ interfaceTypesToCreate: { local: { apiName: interfaceName, displayMetadata: { displayName: interfaceName }, propertiesV3: [] } } });
	const interfaceRid = result.createdInterfaceTypes.local as string;
	const objects = await call("/map-rendering-service/api/searchObjectTypes", { query: object.apiName });
	expect(objects.objectTypes.map((item: { rid: string }) => item.rid)).toContain(object.rid);
	expect((await call("/map-rendering-service/api/searchObjectTypes", { query: "no-matching-map-type" })).objectTypes).toEqual([]);
	const interfaces = await call("/map-rendering-service/api/searchInterfaceTypes", { query: interfaceName });
	expect(interfaces.interfaceTypes.map((item: { rid: string }) => item.rid)).toContain(interfaceRid);
	expect((await call("/map-rendering-service/api/searchInterfaceTypes", { query: "no-matching-map-interface" })).interfaceTypes).toEqual([]);
	const metadata = await call("/map-rendering-service/api/renderMetadata", { objectTypes: [object.rid], interfaceTypes: [interfaceRid] });
	expect(metadata.objectTypes[object.rid].properties).toEqual(object.propertyTypes);
	expect(metadata.interfaceTypes[interfaceRid].interfaceTypeRid).toBe(interfaceRid);
	expect((await call("/map-rendering-service/api/renderMetadata", { objectTypes: ["missing"] })).objectTypes).toEqual({});
	const compatibility = await call("/map-rendering-service/api/bulkCheckMrsCompatibility", { objectTypes: [object.rid, "missing"] });
	expect(compatibility.objectTypes[object.rid].compatibility).toBe(metadata.objectTypes[object.rid].compatibility);
	expect(compatibility.objectTypes.missing.compatibility).toBe("NEVER");
	expect((await call("/map-rendering-service/api/bulkCheckMrsCompatibility", { objectTypes: [] })).objectTypes).toEqual({});
	const rid = "ri.function-registry.main.function.sum-order-amounts";
	const specs = await call("/map-rendering-service/api/loadFunctionRendererSpecs", { functions: [{ functionRid: rid, version: "1.0.0" }, { functionRid: rid, version: "1.1.0" }] });
	expect(specs.specs.map((spec: { version: string }) => spec.version)).toEqual(["1.0.0", "1.1.0"]);
	expect(specs.specs[0].inputs).toHaveLength(1);
	expect(specs.specs[1].inputs).toHaveLength(2);
	expect((await call("/map-rendering-service/api/loadFunctionRendererSpecs", { functions: [] })).specs).toEqual([]);
});
