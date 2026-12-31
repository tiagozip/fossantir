import { describe, expect, test } from "bun:test";
import { restoreMapView } from "../../web/gotham/gaia-view";

describe("Gaia saved map view", () => {
	test("restores a valid view and normalizes wrapped longitudes", () => {
		expect(restoreMapView({ lon: 5, lat: 50, zoom: 9 })).toEqual({ lon: 5, lat: 50, zoom: 9 });
		expect(restoreMapView({ lon: 365, lat: 50, zoom: 9 })).toEqual({ lon: 5, lat: 50, zoom: 9 });
	});
	test("rejects malformed camera values instead of sending them to MapLibre", () => {
		expect(restoreMapView({ lon: "NaN", lat: 0, zoom: 4 })).toBeUndefined();
		expect(restoreMapView({ lon: 0, lat: 91, zoom: 4 })).toBeUndefined();
		expect(restoreMapView({ lon: 0, lat: 0, zoom: Infinity })).toBeUndefined();
		expect(restoreMapView({ lon: 0, lat: 0, zoom: 25 })).toBeUndefined();
	});
});
