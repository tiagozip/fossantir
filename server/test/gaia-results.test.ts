import { describe, expect, test } from "bun:test";
import type { Obj } from "../../web/gotham/api";
import { committedMapResultKeys, mapQueryResults, selectMapResults } from "../../web/gotham/gaia-results";

const airport = (key: string, lat: number) => ({ __apiName: "airports", __primaryKey: key, lat, lon: 5 }) as Obj;

describe("Gaia Search Results confirmation", () => {
	test("previews the actual query and adds only selected results", () => {
		const first = airport("first", 50);
		const second = airport("second", 49);
		const outside = airport("outside", -40);
		const results = mapQueryResults([first, second, outside], { objectType: "airports", title: "Near", start: "", end: "", bounds: { west: 0, east: 10, south: 45, north: 55 } });
		expect(results.map((object) => object.__primaryKey)).toEqual(["first", "second"]);
		expect(selectMapResults(results, new Set(["second"]))).toEqual([second]);
		expect(selectMapResults(results, new Set())).toEqual([]);
		expect(committedMapResultKeys(results, new Set(["first", "second"]))).toBeUndefined();
		expect(committedMapResultKeys(results, new Set(["second"]))).toEqual(["second"]);
		expect(committedMapResultKeys(results, new Set(["second"]), ["second"])).toEqual(["second"]);
	});
	test("retains every match beyond the first object page", () => {
		const objects = Array.from({ length: 501 }, (_, index) => airport(String(index), 50));
		const results = mapQueryResults(objects, { objectType: "airports", title: "All airports", start: "", end: "" });
		expect(results).toHaveLength(501);
		expect(selectMapResults(results, new Set(["500"]))[0]?.__primaryKey).toBe("500");
	});
	test("forwards object type schemas so metadata-defined geoshape properties match in Search Results", () => {
		const type = { apiName: "regions", displayName: "Region", primaryKey: "id", properties: { boundary: { dataType: { type: "geoshape" } } } };
		const inside = { __apiName: "regions", __primaryKey: "R1", boundary: { type: "Polygon", coordinates: [[[4.8, 49.8], [5.2, 49.8], [5.2, 50.2], [4.8, 50.2], [4.8, 49.8]]] } } as Obj;
		const outside = { __apiName: "regions", __primaryKey: "R2", boundary: { type: "Polygon", coordinates: [[[20, 49.8], [21, 49.8], [21, 50.2], [20, 50.2], [20, 49.8]]] } } as Obj;
		const results = mapQueryResults([inside, outside], { objectType: "regions", title: "Bounded regions", start: "", end: "", bounds: { west: 0, east: 10, south: 45, north: 55 } }, Date.now(), [type]);
		expect(results.map((item) => item.__primaryKey)).toEqual(["R1"]);
	});
});
