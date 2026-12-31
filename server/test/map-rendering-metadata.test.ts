import { expect, test } from "bun:test";
import service from "../services/map-rendering-service";
import { allObjectTypes } from "../services/ontology-metadata";
import { modifyOntology } from "../lib/ontology-changes";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/map-rendering-service/api${path}`);
	const response = await service.handle({ req: new Request(url, { method: "PUT" }), url, path: url.pathname, method: "PUT", body: async () => payload });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("map metadata and searches read ontology definitions", async () => {
	const object = allObjectTypes()[0];
	expect(object).toBeDefined();
	const objects = await call("/searchObjectTypes", { query: object.apiName });
	expect(objects.objectTypes.some((entry: { rid: string }) => entry.rid === object.rid)).toBe(true);
	const result = await modifyOntology({ interfaceTypesToCreate: { local: { apiName: `MapInterface${crypto.randomUUID().replaceAll("-", "")}`, displayMetadata: { displayName: "Map searchable interface" }, propertiesV3: [] } } });
	const interfaceRid = result.createdInterfaceTypes.local as string;
	const interfaces = await call("/searchInterfaceTypes", { query: "Map searchable interface" });
	expect(interfaces.interfaceTypes.map((entry: { rid: string }) => entry.rid)).toContain(interfaceRid);
	const style = await call("/styleMetadata", { objectTypes: [object.rid], interfaceTypes: [interfaceRid] });
	expect(style.objectTypes[object.rid].properties).toEqual(object.propertyTypes);
	expect(style.interfaceTypes[interfaceRid].interfaceTypeRid).toBe(interfaceRid);
	const render = await call("/renderMetadata", { objectTypes: [object.rid] });
	expect(render.objectTypes[object.rid].objectTypeRid).toBe(object.rid);
	const compatible = await call("/bulkCheckMrsCompatibility", { objectTypes: [object.rid, "missing"] });
	expect(compatible.objectTypes.missing.compatibility).toBe("NEVER");
	expect(compatible.objectTypes[object.rid].compatibility).toBe(render.objectTypes[object.rid].compatibility);
	const missing = "NoSuchMapType";
	expect((await call("/searchObjectTypes", { query: missing })).objectTypes).toEqual([]);
	expect((await call("/searchInterfaceTypes", { query: missing })).interfaceTypes).toEqual([]);
	expect((await call("/styleMetadata", { objectTypes: [missing] })).objectTypes).toEqual({});
	expect((await call("/renderMetadata", { objectTypes: [missing] })).objectTypes).toEqual({});
	expect((await call("/bulkCheckMrsCompatibility", { objectTypes: [missing] })).objectTypes).toEqual({ [missing]: { compatibility: "NEVER" } });
});
