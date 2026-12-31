import { describe, expect, test } from "bun:test";
import type { Obj, ObjectType } from "../../web/gotham/api";
import { geoJsonFilename, mapGeoJson } from "../../web/gotham/gaia-export";

describe("Gaia GeoJSON export", () => {
	test("exports actual located objects and closed polygon rings with annotation metadata", () => {
		const object = { __apiName: "places", __primaryKey: "a", lat: 52, lon: 4, name: "Place" } as Obj;
		const coords: [number, number][] = [[4, 52], [5, 52], [4, 53]];
		const result = mapGeoJson([object, { __apiName: "person", __primaryKey: "b" } as Obj], [{ id: "area", kind: "polygon", coords, label: "Area", color: "#fff" }]);
		expect(result.features).toHaveLength(2);
		expect(result.features[0].geometry).toEqual({ type: "Point", coordinates: [4, 52] });
		expect(result.features[1].geometry).toEqual({ type: "Polygon", coordinates: [[...coords, coords[0]]] });
		expect(result.features[1].properties).toEqual({ id: "area", label: "Area", color: "#fff", annotation: true });
	});
	test("exports every typed object geometry with its source property and closed polygon holes", () => {
		const type = {
			apiName: "routes", displayName: "Routes", primaryKey: "id",
			properties: {
				position: { dataType: { type: "geopoint" } },
				path: { dataType: { type: "geoshape" } },
				boundary: { dataType: { type: "geoshape" } },
			},
		} as ObjectType;
		const outer: [number, number][] = [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]];
		const hole: [number, number][] = [[1, 1], [1, 2], [2, 2], [1, 1]];
		const object = {
			__apiName: "routes", __primaryKey: "r1", name: "Route",
			position: { type: "geoPoint", geoPoint: { longitude: -70, latitude: 40 } },
			path: { type: "geoShape", geoShape: { type: "LineString", coordinates: [[0, 0], [1, 1]] } },
			boundary: { type: "Polygon", coordinates: [outer, hole] },
		} as Obj;
		const result = mapGeoJson([object], [], [type]);
		expect(result.features).toHaveLength(3);
		expect(result.features.map(item => item.properties.geometryProperty)).toEqual(["position", "path", "boundary"]);
		expect(result.features.map(item => item.geometry)).toEqual([
			{ type: "Point", coordinates: [-70, 40] },
			{ type: "LineString", coordinates: [[0, 0], [1, 1]] },
			{ type: "Polygon", coordinates: [outer, hole] },
		]);
	});

	test("does not duplicate a legacy point when metadata geometry is exported", () => {
		const object = { __apiName: "places", __primaryKey: "a", lat: 52, lon: 4, shape: { type: "Point", coordinates: [5, 53] } } as Obj;
		const type = { apiName: "places", displayName: "Places", primaryKey: "id", properties: { shape: { dataType: { type: "geoshape" } } } } as ObjectType;
		const result = mapGeoJson([object], [], [type]);
		expect(result.features).toHaveLength(1);
		expect(result.features[0].geometry).toEqual({ type: "Point", coordinates: [5, 53] });
		expect(result.features[0].properties.geometryProperty).toBe("shape");
	});

	test("skips malformed typed shapes without dropping other objects or annotations", () => {
		const invalid = { __apiName: "places", __primaryKey: "bad", geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 1]]] } } as Obj;
		const valid = { __apiName: "places", __primaryKey: "good", lat: 2, lon: 1 } as Obj;
		const annotation = { id: "point", kind: "point" as const, coords: [[3, 4] as [number, number]], label: "Note", color: "#fff" };
		const result = mapGeoJson([invalid, valid], [annotation]);
		expect(result.features).toHaveLength(2);
		expect(result.features.map(item => item.geometry)).toEqual([{ type: "Point", coordinates: [1, 2] }, { type: "Point", coordinates: [3, 4] }]);
	});

	test("uses a safe download name without path separators", () => {
		expect(geoJsonFilename("  My/map: route ")).toBe("My_map_ route.geojson");
		expect(geoJsonFilename(" ")).toBe("Untitled map.geojson");
	});
});
