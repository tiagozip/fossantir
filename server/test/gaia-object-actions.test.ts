import { afterEach, expect, spyOn, test } from "bun:test";
import { applyGaiaObjectAction, discoverGaiaObjectActions, GaiaActionValidationError, GaiaReadbackError, type GaiaObjectAction, validateGaiaObjectAction } from "../../web/gotham/gaia-object-actions";
import { geometryValue } from "../lib/geo-writeback";

const objectType = { apiName: "places", displayName: "Places", primaryKey: "id", properties: { id: { dataType: { type: "string" } }, geometry: { dataType: { type: "geopoint" } } } };
const create = { apiName: "create-places", displayName: "Create places", geometryParameter: "point", propertyParameters: { geometry: "point", id: "key" }, parameters: { key: { required: true, dataType: { type: "string" } }, point: { required: true, dataType: { type: "geopoint" } } } };
const modify = { ...create, apiName: "modify-places", objectParameter: "target", parameters: { ...create.parameters, target: { required: true, dataType: { type: "object" } } } };
const action: GaiaObjectAction = { objectType, geometryType: "geopoint", geometryProperty: "geometry", create, modify };
const geometry = { kind: "point" as const, vertices: [[-104, 39] as [number, number]] };
const geojson = { type: "Point", coordinates: [-104, 39] };
const valid = { result: "VALID", parameters: {}, submissionCriteria: [] };
let mock: ReturnType<typeof spyOn> | undefined;
afterEach(() => { mock?.mockRestore(); });

const responses = (values: unknown[]) => {
	const calls: { path: string; body?: { parameters?: unknown; options?: { returnEdits?: string } } }[] = [];
	mock = spyOn(globalThis, "fetch").mockImplementation(async (path, init) => {
		calls.push({ path: String(path), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
		const next = values.shift();
		if (next instanceof Error) throw next;
		return Response.json(next);
	});
	return calls;
};

test("discovers only mapped opted-in interfaces and actions", async () => {
	const metadata = {
		objectTypes: { places: { objectType, implementsInterfaces2: { CreatableGeopoint: { properties: { geometry: "geometry" } } } }, unregistered: { objectType: { ...objectType, apiName: "unregistered" } } },
		interfaceTypes: { CreatableGeopoint: { apiName: "CreatableGeopoint", displayName: "Creatable Geopoint", implementedByObjectTypes: ["places", "unregistered"], properties: {} } },
		actionTypes: { create: { ...create, operations: [{ type: "createObject", objectTypeApiName: "places" }] }, modify: { ...modify, operations: [{ type: "modifyObject", objectTypeApiName: "places" }] } },
	};
	const calls = responses([metadata]);
	expect(await discoverGaiaObjectActions()).toEqual([action]);
	expect(calls[0].path).toEndWith("/fullMetadata?gaiaDiscovery=true");
	mock?.mockRestore();
	responses([{ ...metadata, actionTypes: { create: { ...metadata.actionTypes.create, parameters: { ...create.parameters, point: { required: true, dataType: { type: "string" } } } } } }]);
	expect(await discoverGaiaObjectActions()).toEqual([]);
	mock?.mockRestore();
	responses([{ ...metadata, interfaceTypes: { CreatableGeopoint: { ...metadata.interfaceTypes.CreatableGeopoint, apiName: "NotCreatableGeopoint", displayName: "Not Creatable Geopoint" } } }]);
	expect(await discoverGaiaObjectActions()).toEqual([]);
});

test("validate maps geometry and modify target without applying", async () => {
	const calls = responses([valid]);
	expect(await validateGaiaObjectAction(action, { geometry, parameters: {}, primaryKey: "x" })).toEqual(valid);
	expect(calls).toHaveLength(1);
	expect(calls[0].path).toEndWith("/modify-places/validate");
	expect(calls[0].body?.parameters).toEqual({ target: "x", point: geojson });
});

test("apply validates then reads the actual created object", async () => {
	const object = { __apiName: "places", __primaryKey: "x", geometry: geojson };
	const calls = responses([valid, { validation: valid, edits: { edits: [{ type: "addObject", objectType: "places", primaryKey: "x" }] } }, object]);
	expect((await applyGaiaObjectAction(action, { geometry, parameters: { key: "x" } })).object).toEqual(object);
	expect(calls.map((call) => call.path.split("/").pop())).toEqual(["validate", "apply", "x"]);
	expect(calls[1].body?.options?.returnEdits).toBe("ALL");
	mock?.mockRestore();
	const wrapped = { ...object, geometry: { type: "geoPoint", geoPoint: { longitude: -104, latitude: 39 } } };
	responses([valid, { validation: valid, edits: { edits: [{ type: "addObject", objectType: "places", primaryKey: "wrapped" }] } }, wrapped]);
	expect((await applyGaiaObjectAction(action, { geometry, parameters: { key: "wrapped" } })).object).toEqual(wrapped);
});

test("invalid validation blocks apply and readback failure is committed", async () => {
	const invalid = { ...valid, result: "INVALID" };
	const calls = responses([invalid]);
	await expect(applyGaiaObjectAction(action, { geometry, parameters: {} })).rejects.toBeInstanceOf(GaiaActionValidationError);
	expect(calls).toHaveLength(1);
	mock?.mockRestore();
	responses([valid, { validation: valid, edits: { edits: [{ type: "modifyObject", objectType: "places", primaryKey: "x" }] } }, new Error("read failed")]);
	try { await applyGaiaObjectAction(action, { geometry, parameters: {}, primaryKey: "x" }); throw new Error("expected error"); } catch (error) {
		expect(error).toBeInstanceOf(GaiaReadbackError);
		expect((error as GaiaReadbackError).committed).toBe(true);
	}
});

test("geometry guard rejects invalid creation before requests", async () => {
	const calls = responses([]);
	await expect(validateGaiaObjectAction(action, { geometry: { kind: "point", vertices: [[190, 0]] }, parameters: {} })).rejects.toThrow();
	const shape = { ...action, geometryType: "geoshape" as const };
	await expect(validateGaiaObjectAction(shape, { geometry: { kind: "line", vertices: [[179, 0], [-179, 1]] }, parameters: {} })).rejects.toThrow("antimeridian");
	expect(calls).toHaveLength(0);
});

test("server geometry codec validates WGS84 rings and tagged points", () => {
	expect(geometryValue({ type: "geoPoint", geoPoint: { longitude: -104, latitude: 39 } }, "GEOPOINT")).toEqual(geojson);
	expect(geometryValue({ type: "Point", coordinates: [0, 91] }, "GEOPOINT")).toBeUndefined();
	expect(geometryValue({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, "GEOSHAPE")).toBeDefined();
	expect(geometryValue({ type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1]]] }, "GEOSHAPE")).toBeUndefined();
});
