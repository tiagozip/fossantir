import { describe, expect, test } from "bun:test";
import type { Obj, ObjectType } from "../../web/gotham/api";
import { matchesMapQuery, queryLayerVisible } from "../../web/gotham/gaia-query";
import { mapSearchObjects, matchesMapSearch } from "../../web/gotham/gaia-search";

const airports = { apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "city", properties: {} } as ObjectType;
const flights = { apiName: "flights", displayName: "Flight", pluralDisplayName: "Flights", primaryKey: "id", titleProperty: "id", properties: {} } as ObjectType;
const objects = [
	{ __apiName: "airports", __primaryKey: "AMS", city: "Amsterdam" },
	{ __apiName: "airports", __primaryKey: "LHR", city: "London" },
] as Obj[];

describe("Gaia query layer tree", () => {
	test("keeps the layer tree synchronized with the active query", () => {
		const query = { objectType: "airports", start: "", end: "", title: "Airports" };
		const filtered = objects.filter((object) => matchesMapQuery(object, query));
		expect(matchesMapSearch(airports, filtered, "")).toBe(true);
		expect(mapSearchObjects(airports, filtered, "ams").map((object) => object.__primaryKey)).toEqual(["AMS"]);
		expect(queryLayerVisible(airports, query)).toBe(true);
		expect(queryLayerVisible(flights, query)).toBe(false);
		expect(queryLayerVisible(flights)).toBe(true);
	});
	test("shows an active queried layer with zero matching objects", () => {
		const query = { objectType: "airports", start: "2099-01-01", end: "", title: "Future airports" };
		const filtered = objects.filter((object) => matchesMapQuery(object, query));
		expect(filtered).toHaveLength(0);
		expect(matchesMapSearch(airports, filtered, "")).toBe(true);
	});
});
