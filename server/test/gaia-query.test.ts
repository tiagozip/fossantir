import { describe, expect, test } from "bun:test";
import type { Obj } from "../../web/gotham/api";
import { mapQueryDraft, matchesMapQuery, restoreMapQuery, selectedMapQueryKeys, validMapBounds, validMapPolygon } from "../../web/gotham/gaia-query";

const object = { __apiName: "flights", __primaryKey: "F1", date: "2025-01-12T12:00:00Z" } as Obj;
const query = { objectType: "flights", start: "2025-01-10", end: "2025-01-15", title: "Flights" };

describe("Gaia object search", () => {
	test("restores saved query state without trusting malformed maps", () => {
		expect(restoreMapQuery(JSON.parse(JSON.stringify(query)))).toEqual({ ...query, live: false, rollingDays: undefined, radius: undefined, bounds: undefined, polygon: undefined, selectedKeys: undefined });
		expect(restoreMapQuery(null)).toBeUndefined();
		expect(restoreMapQuery({ ...query, start: "2025-02-01" })).toBeUndefined();
		expect(restoreMapQuery({ ...query, start: "2025-02-30" })).toBeUndefined();
		expect(restoreMapQuery({ ...query, rollingDays: -1 })?.rollingDays).toBeUndefined();
		expect(restoreMapQuery({ ...query, rollingDays: 7, live: true })?.live).toBe(true);
	});
	test("filters by object type and inclusive intrinsic date in UTC", () => {
		expect(matchesMapQuery(object)).toBe(true);
		expect(matchesMapQuery(object, query)).toBe(true);
		expect(matchesMapQuery(object, { ...query, objectType: "airports" })).toBe(false);
		expect(matchesMapQuery(object, { ...query, start: "2025-01-12", end: "2025-01-12" })).toBe(true);
		expect(matchesMapQuery(object, { ...query, end: "2025-01-11" })).toBe(false);
		expect(matchesMapQuery({ ...object, date: "2025-02-30" }, query)).toBe(false);
		expect(matchesMapQuery({ ...object, date: "2025-01-12T23:30:00-05:00" }, { ...query, start: "2025-01-12", end: "2025-01-12" })).toBe(false);
		expect(matchesMapQuery({ ...object, date: "2025-01-12T23:30:00-05:00" }, { ...query, start: "2025-01-13", end: "2025-01-13" })).toBe(true);
		expect(matchesMapQuery({ ...object, date: "2025-01-13T01:30:00+04:00" }, { ...query, start: "2025-01-12", end: "2025-01-12" })).toBe(true);
	});
	test("recalculates rolling windows relative to the evaluation time", () => {
		const rolling = { ...query, start: "", end: "", rollingDays: 2 };
		expect(matchesMapQuery(object, rolling, Date.parse("2025-01-14T12:00:00Z"))).toBe(true);
		expect(matchesMapQuery(object, rolling, Date.parse("2025-01-14T12:00:01Z"))).toBe(false);
		expect(matchesMapQuery(object, rolling, Date.parse("2025-01-12T11:59:59Z"))).toBe(false);
	});
	test("reopens a saved search with its original date, type and radius controls", () => {
		const saved = { ...query, rollingDays: 4, live: true, radius: { lon: 1, lat: 2, km: 5 } };
		const draft = mapQueryDraft(saved, "airports", { lon: 10, lat: 20 });
		expect(draft.objectType).toBe("flights");
		expect(draft.dateMode).toBe("rolling");
		expect(draft.rollingDays).toBe(4);
		expect(draft.live).toBe(true);
		expect([draft.lon, draft.lat, draft.km]).toEqual(["1", "2", "5"]);
		expect(mapQueryDraft(undefined, "airports", { lon: 10, lat: 20 }).radiusEnabled).toBe(false);
	});
	test("filters geocoded objects near a saved center across the date line", () => {
		const radius = { lon: 179.99, lat: 0, km: 5 };
		const restored = restoreMapQuery({ ...query, radius });
		expect(restored?.radius).toEqual(radius);
		expect(matchesMapQuery({ ...object, lat: 0, lon: -179.99 }, restored)).toBe(true);
		expect(matchesMapQuery({ ...object, lat: 0, lon: -179.9 }, restored)).toBe(false);
		expect(matchesMapQuery(object, restored)).toBe(false);
		expect(restoreMapQuery({ ...query, radius: { ...radius, lat: 91 } })).toBeUndefined();
	});
	test("captures and restores the geographic view including the international date line", () => {
		const bounds = { west: 170, east: 190, south: -10, north: 10 };
		expect(validMapBounds(bounds)).toEqual(bounds);
		const saved = restoreMapQuery({ ...query, start: "", end: "", bounds });
		expect(saved?.bounds).toEqual(bounds);
		expect(mapQueryDraft(saved, "airports", { lon: 0, lat: 0 }).bounds).toEqual(bounds);
		expect(matchesMapQuery({ ...object, lat: 2, lon: -179 }, saved)).toBe(true);
		expect(matchesMapQuery({ ...object, lat: 2, lon: 179 }, saved)).toBe(true);
		expect(matchesMapQuery({ ...object, lat: 2, lon: 0 }, saved)).toBe(false);
		expect(matchesMapQuery({ ...object, lat: 20, lon: 179 }, saved)).toBe(false);
		expect(restoreMapQuery({ ...query, bounds: { ...bounds, east: 169 } })).toBeUndefined();
		expect(restoreMapQuery({ ...query, bounds: { ...bounds, north: Number.NaN } })).toBeUndefined();
	});
	test("searches within a drawn polygon and restores its shape", () => {
		const polygon: [number, number][] = [[4, 49], [6, 49], [6, 51], [4, 51]];
		const saved = restoreMapQuery({ ...query, start: "", end: "", polygon });
		expect(saved?.polygon).toEqual(polygon);
		expect(mapQueryDraft(saved, "airports", { lon: 0, lat: 0 }).polygon).toEqual(polygon);
		expect(matchesMapQuery({ ...object, lat: 50, lon: 5 }, saved)).toBe(true);
		expect(matchesMapQuery({ ...object, lat: 50, lon: 4 }, saved)).toBe(true);
		expect(matchesMapQuery({ ...object, lat: 50, lon: 7 }, saved)).toBe(false);
		const dateline: [number, number][] = [[179, -1], [-179, -1], [-179, 1], [179, 1]];
		expect(matchesMapQuery({ ...object, lat: 0, lon: -179.5 }, { ...query, start: "", end: "", polygon: dateline })).toBe(true);
		expect(matchesMapQuery({ ...object, lat: 0, lon: 0 }, { ...query, start: "", end: "", polygon: dateline })).toBe(false);
		expect(validMapPolygon([[4, 49], [6, 49]])).toBeUndefined();
		expect(validMapPolygon([[4, 49], [4, 49], [4, 49]])).toBeUndefined();
		expect(validMapPolygon([[4, 49], [5, 49], [6, 49]])).toBeUndefined();
		expect(restoreMapQuery({ ...query, polygon: [[4, 49], [6, 49], [6, 91]] })).toBeUndefined();
	});
	test("restores a selected subset instead of expanding to all objects", () => {
		const selected = restoreMapQuery({ ...query, start: "", end: "", selectedKeys: ["F1"] });
		expect(selected?.selectedKeys).toEqual(["F1"]);
		expect(mapQueryDraft(selected, "airports", { lon: 0, lat: 0 }).selectedKeys).toEqual(["F1"]);
		expect(selectedMapQueryKeys("flights", undefined, selected)).toEqual(["F1"]);
		expect(selectedMapQueryKeys("flights", { ...object, __primaryKey: "F2" }, selected)).toEqual(["F2"]);
		expect(selectedMapQueryKeys("airports", undefined, selected)).toBeUndefined();
		expect(matchesMapQuery(object, selected)).toBe(true);
		expect(matchesMapQuery({ ...object, __primaryKey: "F2" }, selected)).toBe(false);
		expect(restoreMapQuery({ ...query, selectedKeys: ["F1", null] })).toBeUndefined();
	});
	test("matches geopoint, geoshape, and metadata-defined geospatial properties in radius, bounds, and polygon searches", () => {
		const bounds = { west: 0, east: 10, south: 45, north: 55 };
		const polygon: [number, number][] = [[4, 49], [6, 49], [6, 51], [4, 51]];
		const radius = { lon: 5, lat: 50, km: 20 };
		const geoPointObj = { __apiName: "points", __primaryKey: "P1", geometry: { type: "Point", coordinates: [5, 50] } } as Obj;
		const geoShapeObj = { __apiName: "shapes", __primaryKey: "S1", geometry: { type: "Polygon", coordinates: [[[4.5, 49.5], [5.5, 49.5], [5.5, 50.5], [4.5, 50.5], [4.5, 49.5]]] } } as Obj;
		const enclosingShape = { __apiName: "shapes", __primaryKey: "S2", geometry: { type: "Polygon", coordinates: [[[1, 46], [9, 46], [9, 54], [1, 54], [1, 46]]] } } as Obj;
		const crossingLine = { __apiName: "shapes", __primaryKey: "L1", geometry: { type: "LineString", coordinates: [[-5, 50], [15, 50]] } } as Obj;
		const crossingPolygon = { __apiName: "shapes", __primaryKey: "S4", geometry: { type: "Polygon", coordinates: [[[-5, 49.5], [15, 49.5], [15, 50.5], [-5, 50.5], [-5, 49.5]]] } } as Obj;
		const outsideShape = { __apiName: "shapes", __primaryKey: "S3", geometry: { type: "Polygon", coordinates: [[[20, 49], [22, 49], [22, 51], [20, 51], [20, 49]]] } } as Obj;
		const customType = { apiName: "regions", displayName: "Region", primaryKey: "id", properties: { boundary: { dataType: { type: "geoshape" } } } };
		const customRegion = { __apiName: "regions", __primaryKey: "R1", boundary: { type: "Polygon", coordinates: [[[4.8, 49.8], [5.2, 49.8], [5.2, 50.2], [4.8, 50.2], [4.8, 49.8]]] } } as Obj;
		expect(matchesMapQuery(geoPointObj, { objectType: "points", start: "", end: "", title: "Points", radius })).toBe(true);
		expect(matchesMapQuery(geoPointObj, { objectType: "points", start: "", end: "", title: "Points", bounds })).toBe(true);
		expect(matchesMapQuery(geoPointObj, { objectType: "points", start: "", end: "", title: "Points", polygon })).toBe(true);
		expect(matchesMapQuery(geoShapeObj, { objectType: "shapes", start: "", end: "", title: "Shapes", radius })).toBe(true);
		expect(matchesMapQuery(geoShapeObj, { objectType: "shapes", start: "", end: "", title: "Shapes", bounds })).toBe(true);
		expect(matchesMapQuery(geoShapeObj, { objectType: "shapes", start: "", end: "", title: "Shapes", polygon })).toBe(true);
		expect(matchesMapQuery(enclosingShape, { objectType: "shapes", start: "", end: "", title: "Shapes", radius })).toBe(true);
		expect(matchesMapQuery(enclosingShape, { objectType: "shapes", start: "", end: "", title: "Shapes", polygon })).toBe(true);
		expect(matchesMapQuery(crossingLine, { objectType: "shapes", start: "", end: "", title: "Shapes", radius })).toBe(true);
		expect(matchesMapQuery(crossingLine, { objectType: "shapes", start: "", end: "", title: "Shapes", bounds })).toBe(true);
		expect(matchesMapQuery(crossingLine, { objectType: "shapes", start: "", end: "", title: "Shapes", polygon })).toBe(true);
		expect(matchesMapQuery(crossingPolygon, { objectType: "shapes", start: "", end: "", title: "Shapes", radius })).toBe(true);
		expect(matchesMapQuery(crossingPolygon, { objectType: "shapes", start: "", end: "", title: "Shapes", bounds })).toBe(true);
		expect(matchesMapQuery(crossingPolygon, { objectType: "shapes", start: "", end: "", title: "Shapes", polygon })).toBe(true);
		expect(matchesMapQuery(outsideShape, { objectType: "shapes", start: "", end: "", title: "Shapes", radius })).toBe(false);
		expect(matchesMapQuery(outsideShape, { objectType: "shapes", start: "", end: "", title: "Shapes", bounds })).toBe(false);
		expect(matchesMapQuery(outsideShape, { objectType: "shapes", start: "", end: "", title: "Shapes", polygon })).toBe(false);
		expect(matchesMapQuery(customRegion, { objectType: "regions", start: "", end: "", title: "Regions", polygon }, Date.now(), [customType])).toBe(true);
	});
	test("does not mistake date-line line segments for segments crossing Greenwich", () => {
		const line = { __apiName: "routes", __primaryKey: "date-line", geometry: { type: "LineString", coordinates: [[179, 0], [-179, 0]] } } as Obj;
		const base = { objectType: "routes", start: "", end: "", title: "Routes" };
		expect(matchesMapQuery(line, { ...base, radius: { lon: 0, lat: 0, km: 10 } })).toBe(false);
		expect(matchesMapQuery(line, { ...base, bounds: { west: -1, east: 1, south: -1, north: 1 } })).toBe(false);
		expect(matchesMapQuery(line, { ...base, polygon: [[-1, -1], [1, -1], [1, 1], [-1, 1]] })).toBe(false);
		expect(matchesMapQuery(line, { ...base, radius: { lon: 180, lat: 0, km: 10 } })).toBe(true);
		expect(matchesMapQuery(line, { ...base, bounds: { west: 179.5, east: 180.5, south: -1, north: 1 } })).toBe(true);
		expect(matchesMapQuery(line, { ...base, polygon: [[179.5, -1], [-179.5, -1], [-179.5, 1], [179.5, 1]] })).toBe(true);
	});
	test("does not include undated objects in a bounded search", () => {
		const undated = { __apiName: "flights", __primaryKey: "F2" } as Obj;
		expect(matchesMapQuery(undated, query)).toBe(false);
		expect(matchesMapQuery(undated, { ...query, start: "", end: "" })).toBe(true);
	});
});
