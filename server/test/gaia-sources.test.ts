import { describe, expect, test } from "bun:test";
import type { ObjectType } from "../../web/gotham/api";
import { findMapSourceTypes } from "../../web/gotham/gaia-sources";

const type = (apiName: string, displayName: string) => ({ apiName, displayName }) as ObjectType;

describe("Gaia Data sources object type search", () => {
	test("finds source types by display or API name", () => {
		const types = [type("civilian-airports", "Airports"), type("scheduled_flights", "Flights")];
		expect(findMapSourceTypes(types, "airport")).toEqual([types[0]]);
		expect(findMapSourceTypes(types, "SCHEDULED_")).toEqual([types[1]]);
		expect(findMapSourceTypes(types, "  ")).toEqual(types);
		expect(findMapSourceTypes(types, "missing")).toEqual([]);
	});
});
