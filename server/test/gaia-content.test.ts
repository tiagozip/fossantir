import { describe, expect, test } from "bun:test";
import { applyMapLayerVisibility, restoreMapAnnotations, restoreMapLayerDescriptions, restoreMapLayerLocks, restoreMapLayerNames, restoreMapLayerVisibility, restoreMapLiveSources } from "../../web/gotham/gaia-content";

describe("Gaia saved map content", () => {
	test("restores real annotations and skips malformed overlays", () => {
		const point = { id: "a", kind: "point", coords: [[4, 52]], label: "Incident", color: "#f00" };
		const line = { id: "b", kind: "line", coords: [[4, 52], [5, 53]], label: "Route", color: "#fff" };
		expect(restoreMapAnnotations([point, { ...line, coords: "broken" }, line])).toEqual([point, line]);
		expect(restoreMapAnnotations([{ ...point, coords: [[Number.NaN, 52]] }])).toEqual([]);
		expect(restoreMapAnnotations([{ ...line, coords: [[4, 52]] }])).toEqual([]);
	});
	test("applies hidden layer state after asynchronous object loading", () => {
		const layers = [{ type: { apiName: "airports" }, visible: true }, { type: { apiName: "flights" }, visible: true }];
		const states = restoreMapLayerVisibility([{ type: "airports", visible: false }]);
		expect(applyMapLayerVisibility(layers, states).map((layer) => layer.visible)).toEqual([false, true]);
		expect(layers[0].visible).toBe(true);
	});
	test("rejects malformed layer states and live source ids", () => {
		expect(restoreMapLayerVisibility([{ type: "airports", visible: false }, { type: "flights", visible: "no" }])).toEqual([{ type: "airports", visible: false }]);
		expect(restoreMapLiveSources(["iss", 3, null, "", "adsb-lol"])).toEqual(["iss", "adsb-lol"]);
		expect(restoreMapAnnotations("garbage")).toEqual([]);
	});
	test("restores trimmed layer names and ignores blanks", () => {
		expect(restoreMapLayerNames([{ type: "airports", name: "  Hubs " }, { type: "ports", name: "   " }, { type: "flights", name: 3 }, null])).toEqual({ airports: "Hubs" });
		expect(restoreMapLayerNames(undefined)).toEqual({});
	});
	test("restores bounded layer descriptions and ignores malformed values", () => {
		expect(restoreMapLayerDescriptions([{ type: "airports", description: "  Civilian hubs  " }, { type: "ports", description: "   " }, { type: "flights", description: 3 }, null])).toEqual({ airports: "Civilian hubs" });
		expect(restoreMapLayerDescriptions(undefined)).toEqual({});
		expect(restoreMapLayerDescriptions([{ type: "airports", description: "x".repeat(2100) }]).airports.length).toBe(2000);
	});
	test("restores locked layers from saved layer states", () => {
		expect([...restoreMapLayerLocks([{ type: "airports", visible: true, locked: true }, { type: "flights", visible: true }, { type: "ports", locked: "yes" }, null])]).toEqual(["airports"]);
		expect(restoreMapLayerLocks("garbage").size).toBe(0);
	});
});
