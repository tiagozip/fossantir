import { describe, expect, test } from "bun:test";
import type { Obj, ObjectType } from "../../web/gotham/api";
import { mapSearchObjects, matchesMapSearch } from "../../web/gotham/gaia-search";

const airports = { apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} } as ObjectType;
const objects = [
	{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam Airport Schiphol" },
	{ __apiName: "airports", __primaryKey: "LHR", name: "London Heathrow" },
] as Obj[];

describe("Gaia map search", () => {
	test("finds titles and automatically limits expanded children to matches", () => {
		expect(matchesMapSearch(airports, objects, "  schipHOL ")).toBe(true);
		expect(mapSearchObjects(airports, objects, "SCHIPHOL").map((obj) => obj.__primaryKey)).toEqual(["AMS"]);
		expect(matchesMapSearch(airports, objects, "no matching airport name")).toBe(false);
	});
	test("matches singular and plural layer names without hiding children", () => {
		expect(matchesMapSearch(airports, objects, "airport")).toBe(true);
		expect(matchesMapSearch(airports, objects, "airports")).toBe(true);
		expect(mapSearchObjects(airports, objects, "airports")).toHaveLength(2);
		expect(mapSearchObjects(airports, objects, "  ")).toHaveLength(2);
	});
});
