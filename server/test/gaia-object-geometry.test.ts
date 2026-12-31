import { describe, expect, test } from "bun:test";
import type { Obj, ObjectType } from "../../web/gotham/api";
import {
	type EditableGeometry,
	type GeometryVertex,
	isGeometryVertex,
	moveGeometryVertex,
	moveObjectGeometry,
	objectGeometryOverlays,
	parseObjectGeometry,
	serializeObjectGeometry,
	validateObjectGeometry,
	validateObjectGeometryForCreate,
} from "../../web/gotham/gaia-object-geometry";

const outer: GeometryVertex[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
const hole: GeometryVertex[] = [[2, 2], [2, 4], [4, 4], [4, 2]];
const polygon = (): EditableGeometry => ({ kind: "polygon", vertices: structuredClone(outer), holes: [structuredClone(hole)] });
const object = (properties: Record<string, unknown> = {}): Obj => ({ __apiName: "places", __primaryKey: "a", ...properties });
const metadata = (properties: Record<string, string>): ObjectType => ({
	apiName: "places", displayName: "Places", primaryKey: "id",
	properties: Object.fromEntries(Object.entries(properties).map(([name, type]) => [name, { dataType: { type } }])),
});

describe("Gaia object geometry codec", () => {
	test("round trips point, line, polygon and holes as independent coordinate arrays", () => {
		const geometries: EditableGeometry[] = [
			{ kind: "point", vertices: [[180, 90]] },
			{ kind: "line", vertices: [[-180, -90], [180, 90]] },
			{ kind: "polygon", vertices: outer }, polygon(),
		];
		for (const geometry of geometries) {
			const before = structuredClone(geometry);
			const serialized = serializeObjectGeometry(geometry);
			expect(serialized).toBeDefined();
			expect(parseObjectGeometry(serialized)).toEqual(geometry);
			expect(parseObjectGeometry(JSON.stringify(serialized))).toEqual(geometry);
			expect(parseObjectGeometry({ type: "Feature", geometry: serialized, properties: {} })).toEqual(geometry);
			const parsed = parseObjectGeometry(serialized);
			if (!parsed) throw new Error("Missing parsed geometry");
			parsed.vertices[0][0] = 25;
			expect(geometry).toEqual(before);
			if (serialized?.type === "Polygon") expect(serialized.coordinates[0][0]).not.toBe(serialized.coordinates[0].at(-1));
		}
	});

	test("polygon editor omits exactly one closing coordinate and serializer restores it", () => {
		const encoded = { type: "Polygon", coordinates: [[...outer, outer[0]], [...hole, hole[0]]] };
		expect(parseObjectGeometry(encoded)).toEqual(polygon());
		expect(serializeObjectGeometry(polygon())).toEqual(encoded);
		expect(parseObjectGeometry({ type: "Polygon", coordinates: [outer] })).toBeUndefined();
		expect(parseObjectGeometry({ type: "Polygon", coordinates: [[...outer, outer[0], outer[0]]] })).toBeUndefined();
	});

	test("rejects invalid WGS84 positions without coercion or dropping altitude", () => {
		for (const coordinates of [[181, 0], [0, -91], [Number.POSITIVE_INFINITY, 0], [0, Number.NaN], ["1", 2], [1], [1, 2, 3], [null, 0], Array(2)]) {
			expect(isGeometryVertex(coordinates)).toBe(false);
			expect(parseObjectGeometry({ type: "Point", coordinates })).toBeUndefined();
		}
		expect(isGeometryVertex([-180, -90])).toBe(true);
		expect(isGeometryVertex([180, 90])).toBe(true);
	});

	test("rejects unsupported or malformed geometry and non-WGS84 CRS", () => {
		for (const value of [undefined, null, "{", [], {}, { type: "Feature", geometry: null }, { type: "FeatureCollection", features: [] }, { type: "MultiPoint", coordinates: [[0, 0]] }, { type: "GeometryCollection", geometries: [] }, { type: "Point", coordinates: [0, 0], crs: {} }, { type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, crs: {} }, { type: "Polygon", coordinates: [] }, { type: "Polygon", coordinates: [null] }]) {
			expect(parseObjectGeometry(value)).toBeUndefined();
		}
	});

	test("validates minimum distinct vertices and prevents incomplete serialization", () => {
		const invalid: EditableGeometry[] = [
			{ kind: "point", vertices: [] }, { kind: "point", vertices: [[0, 0], [1, 1]] },
			{ kind: "line", vertices: [[0, 0]] }, { kind: "line", vertices: [[0, 0], [0, 0]] },
			{ kind: "polygon", vertices: [[0, 0], [1, 1], [0, 0]] },
			{ kind: "polygon", vertices: [...outer, outer[0]] },
			{ kind: "polygon", vertices: outer, holes: [[[1, 1], [2, 2]]] },
			{ kind: "point", vertices: [[0, 0]], holes: [] },
			{ kind: "polygon", vertices: [[0, 0], [1, 0], [1, 0], [0, 1]] },
		];
		for (const geometry of invalid) {
			expect(validateObjectGeometry(geometry)).toBeString();
			expect(serializeObjectGeometry(geometry)).toBeUndefined();
		}
		expect(parseObjectGeometry({ type: "LineString", coordinates: [[0, 0], [0, 0]] })).toBeUndefined();
		expect(validateObjectGeometry(polygon())).toBeUndefined();
	});

	test("rejects antimeridian crossings and zero-area polygons on creation while keeping persisted shapes readable", () => {
		const acrossLine: EditableGeometry = { kind: "line", vertices: [[170, 10], [-170, 10]] };
		const acrossPolygon: EditableGeometry = { kind: "polygon", vertices: [[175, 0], [-175, 0], [-175, 5], [175, 5]] };
		const acrossClosingEdge: EditableGeometry = { kind: "polygon", vertices: [[170, 0], [0, 5], [-170, 0]] };
		const acrossHole: EditableGeometry = { kind: "polygon", vertices: outer, holes: [[[170, 0], [-170, 0], [-170, 1]]] };
		const collinear: EditableGeometry = { kind: "polygon", vertices: [[0, 0], [2, 2], [4, 4]] };
		const bowtie: EditableGeometry = { kind: "polygon", vertices: [[0, 0], [2, 2], [2, 0], [0, 2]] };
		const degenerateHole: EditableGeometry = { kind: "polygon", vertices: outer, holes: [[[1, 1], [2, 2], [3, 3]]] };
		const outsideHole: EditableGeometry = { kind: "polygon", vertices: outer, holes: [[[20, 20], [21, 20], [20, 21]]] };
		const crossingHole: EditableGeometry = { kind: "polygon", vertices: outer, holes: [[[8, 8], [12, 8], [8, 9]]] };
		const nonZeroBowtie: EditableGeometry = { kind: "polygon", vertices: [[0, 0], [4, 4], [0, 4], [3, 0]] };
		const nestedHoles: EditableGeometry = { kind: "polygon", vertices: outer, holes: [hole, [[2.5, 2.5], [3, 2.5], [3, 3]]] };
		for (const geometry of [acrossLine, acrossPolygon, acrossClosingEdge, acrossHole, collinear, bowtie, degenerateHole, outsideHole, crossingHole, nonZeroBowtie, nestedHoles]) {
			expect(validateObjectGeometry(geometry)).toBeUndefined();
			expect(parseObjectGeometry(serializeObjectGeometry(geometry))).toEqual(geometry);
			expect(validateObjectGeometryForCreate(geometry)).toBeString();
		}
		for (const geometry of [
			{ kind: "point", vertices: [[180, 0]] },
			{ kind: "point", vertices: [[-180, 0]] },
			{ kind: "line", vertices: [[-90, 0], [90, 0]] },
			{ kind: "line", vertices: [[170, 0], [180, 10]] },
			{ kind: "polygon", vertices: [[-180, 0], [-179, 0], [-179, 1]] },
			polygon(),
		] as EditableGeometry[]) {
			expect(validateObjectGeometryForCreate(geometry)).toBeUndefined();
		}
	});
});

describe("Gaia geometry edits", () => {
	test("moves a vertex or hole without mutating the input or replacement", () => {
		const input = polygon();
		const before = structuredClone(input);
		const point: GeometryVertex = [3, 3];
		const moved = moveGeometryVertex(input, 0, point, 1);
		expect(moved?.holes?.[0][0]).toEqual(point);
		expect(moved?.vertices).toEqual(outer);
		expect(input).toEqual(before);
		point[0] = 8;
		expect(moved?.holes?.[0][0]).toEqual([3, 3]);
		const firstMoved = moveGeometryVertex(input, 0, [-1, -1]);
		const encoded = firstMoved && serializeObjectGeometry(firstMoved);
		expect(encoded?.type === "Polygon" && encoded.coordinates[0].at(-1)).toEqual([-1, -1]);
		expect(moveGeometryVertex({ kind: "point", vertices: [[0, 0]] }, 0, [1, 2])).toEqual({ kind: "point", vertices: [[1, 2]] });
	});

	test("rejects missing vertices, bad indices and edits that invalidate geometry", () => {
		for (const [index, ring] of [[-1, 0], [0.5, 0], [99, 0], [0, 2], [0, -1], [0, 0.5]]) {
			expect(moveGeometryVertex(polygon(), index, [1, 1], ring)).toBeUndefined();
		}
		expect(moveGeometryVertex(polygon(), 0, [181, 0])).toBeUndefined();
		expect(moveGeometryVertex(polygon(), 0, outer[1])).toBeUndefined();
		expect(moveGeometryVertex({ kind: "line", vertices: [[0, 0], [1, 1]] }, 0, [1, 1])).toBeUndefined();
	});

	test("translates all rings atomically and rejects pole or dateline overflow instead of clipping", () => {
		const input = polygon();
		const before = structuredClone(input);
		const moved = moveObjectGeometry(input, [5, -2]);
		expect(moved?.vertices).toEqual(outer.map(([lon, lat]) => [lon + 5, lat - 2]));
		expect(moved?.holes?.[0]).toEqual(hole.map(([lon, lat]) => [lon + 5, lat - 2]));
		expect(input).toEqual(before);
		for (const delta of [[180, 0], [0, 90], [Number.NaN, 0], [0, Number.POSITIVE_INFINITY]] as GeometryVertex[]) {
			expect(moveObjectGeometry(input, delta)).toBeUndefined();
		}
		expect(moveObjectGeometry(input, [0, 0])).toEqual(input);
		expect(moveObjectGeometry(input, [0, 0])?.vertices).not.toBe(input.vertices);
	});
});

describe("Gaia ontology geometry overlays", () => {
	test("reads metadata-backed GeoJSON strings, point values and preserves editable property identity", () => {
		const input = object({ location: { latitude: 40, longitude: -70 }, route: JSON.stringify({ type: "LineString", coordinates: [[0, 0], [1, 1]] }), boundary: serializeObjectGeometry(polygon()), name: "Place", lat: 8, lon: 9 });
		const types = [metadata({ location: "geopoint", route: "geoshape", boundary: "geoShape", name: "string" })];
		const overlays = objectGeometryOverlays([input], types);
		expect(overlays.map(item => item.property)).toEqual(["location", "route", "boundary"]);
		expect(overlays[0].geometry).toEqual({ kind: "point", vertices: [[-70, 40]] });
		expect(overlays[1].geometry.kind).toBe("line");
		expect(overlays[2].geometry).toEqual(polygon());
		expect(overlays[0].object).toBe(input);
		expect(new Set(overlays.map(item => item.id)).size).toBe(3);
	});

	test("handles typed point/shape wrappers and geohashes without treating labels as positions", () => {
		const input = object({ point: { type: "geoPoint", geoPoint: { latitude: 2, longitude: 1 } }, area: { type: "geoShape", geoShape: serializeObjectGeometry(polygon()) }, hash: "u4pruydqqvj", title: "u4pruydqqvj" });
		const overlays = objectGeometryOverlays([input], [metadata({ point: "geoPoint", area: "geoshape", hash: "geopoint", title: "string" })]);
		expect(overlays).toHaveLength(3);
		expect(overlays[0].geometry.vertices).toEqual([[1, 2]]);
		expect(overlays[2].geometry.vertices[0][0]).toBeCloseTo(10.40744, 4);
		expect(overlays[2].geometry.vertices[0][1]).toBeCloseTo(57.64911, 4);
	});

	test("falls back to validated legacy coordinates or conventional geometry and skips malformed objects", () => {
		const inputs = [object({ lat: "40", lon: "-70" }), object({ __primaryKey: "b", geometry: { type: "Point", coordinates: [3, 4] }, lat: 8, lon: 9 })];
		expect(objectGeometryOverlays(inputs).map(item => item.geometry.vertices)).toEqual([[[-70, 40]], [[3, 4]]]);
		for (const properties of [{ lat: 1 }, { lon: 1 }, { lat: "", lon: 1 }, { lat: null, lon: 1 }, { lat: 1, lon: 200 }, { latitude: false, longitude: 0 }, { location: "garbage" }]) {
			expect(objectGeometryOverlays([object(properties)])).toEqual([]);
		}
	});

	test("uses valid fallback when metadata geometry is empty and never accepts a line in a point property", () => {
		const input = object({ location: { type: "LineString", coordinates: [[0, 0], [1, 1]] }, lat: 4, lon: 5 });
		const overlays = objectGeometryOverlays([input], [metadata({ location: "geopoint" })]);
		expect(overlays).toHaveLength(1);
		expect(overlays[0].property).toBeUndefined();
		expect(overlays[0].geometry.vertices).toEqual([[5, 4]]);
	});

	test("retains conventional string geometry as metadata arrives and decodes backend-compatible points", () => {
		const json = object({ geometry: JSON.stringify({ type: "Point", coordinates: [3, 4] }) });
		expect(objectGeometryOverlays([json], [metadata({ geometry: "string" })])[0].geometry.vertices).toEqual([[3, 4]]);
		const wkt = object({ geometry: "POINT(-70 40)" });
		expect(objectGeometryOverlays([wkt], [metadata({ geometry: "string" })])[0].geometry.vertices).toEqual([[-70, 40]]);
		const pair = object({ location: "40,-70" });
		expect(objectGeometryOverlays([pair], [metadata({ location: "geopoint" })])[0].geometry.vertices).toEqual([[-70, 40]]);
		expect(objectGeometryOverlays([object({ lat: 40, lng: -70 })])[0].geometry.vertices).toEqual([[-70, 40]]);
		expect(objectGeometryOverlays([object({ latitude: 40, long: -70 })])[0].geometry.vertices).toEqual([[-70, 40]]);
	});

	test("keeps stable collision-safe ids across order changes, deduplicates repeated objects and copies vertices", () => {
		const first = object({ __apiName: "a/b", __primaryKey: "c", geometry: { type: "Point", coordinates: [1, 2] } });
		const second = object({ __apiName: "a", __primaryKey: "b/c", geometry: { type: "Point", coordinates: [3, 4] } });
		const overlays = objectGeometryOverlays([first, second, first]);
		expect(overlays).toHaveLength(2);
		expect(overlays[0].id).not.toBe(overlays[1].id);
		expect(objectGeometryOverlays([second, first]).map(item => item.id)).toEqual(overlays.map(item => item.id).reverse());
		overlays[0].geometry.vertices[0][0] = 10;
		expect(first.geometry).toEqual({ type: "Point", coordinates: [1, 2] });
	});
});
