import { describe, expect, test } from "bun:test";
import { fitMapPoints, focusObjectView, geometryPoints } from "../../web/gotham/gaia-bounds";

describe("Gaia zoom to all layers", () => {
	test("uses the shortest longitude arc across the international date line", () => {
		const view = fitMapPoints([[179, 10], [-179, 12]]);
		expect(Math.abs(Math.abs(view?.lon ?? 0) - 180)).toBeLessThan(0.001);
		expect(view?.lat).toBe(11);
		expect(view?.zoom).toBeGreaterThan(7);
	});
	test("keeps a district inside a narrow or short handoff viewport", () => {
		const points: [number, number][] = [[-121, 70], [-119, 70], [-120, 72]];
		const mercator = (lat: number) => Math.asinh(Math.tan(lat * Math.PI / 180)) / (2 * Math.PI);
		for (const viewport of [{ width: 180, height: 550 }, { width: 600, height: 130 }]) {
			const view = fitMapPoints(points, viewport);
			if (!view) throw new Error("No camera for district");
			const scale = 256 * 2 ** view.zoom;
			for (const [lon, lat] of points) {
				expect(Math.abs(lon - view.lon) / 360 * scale).toBeLessThan(viewport.width / 2);
				expect(Math.abs(mercator(lat) - mercator(view.lat)) * scale).toBeLessThan(viewport.height / 2);
			}
		}
	});
	test("fits ordinary points and ignores malformed coordinates", () => {
		const view = fitMapPoints([[4, 52], [6, 54], [Number.NaN, 0], [0, 91]]);
		expect(view?.lon).toBe(5);
		expect(view?.lat).toBe(53);
		expect(view?.zoom).toBeGreaterThan(7);
		expect(fitMapPoints([])).toBeUndefined();
	});
	test("pans to shape center without changing zoom and fits multi-vertex shapes on zoom to selection", () => {
		const polygon: [number, number][] = [[28, 39], [32, 39], [32, 41], [28, 41]];
		const panned = focusObjectView({ lon: 5, lat: 50, zoom: 6 }, polygon);
		expect(panned).toEqual({ lon: 30, lat: 40, zoom: 6 });
		const zoomed = focusObjectView({ lon: 5, lat: 50, zoom: 6 }, polygon, 9, { width: 800, height: 600 });
		expect(zoomed?.lon).toBe(30);
		expect(zoomed?.lat).toBe(40);
		expect(zoomed?.zoom).toBe(fitMapPoints(polygon, { width: 800, height: 600 })?.zoom);
		expect(focusObjectView({ lon: 5, lat: 50, zoom: 6 }, [[4.8, 52.3]])).toEqual({ lon: 4.8, lat: 52.3, zoom: 6 });
		expect(focusObjectView({ lon: 5, lat: 50, zoom: 6 }, [[4.8, 52.3]], 9)).toEqual({ lon: 4.8, lat: 52.3, zoom: 9 });
		expect(focusObjectView({ lon: 5, lat: 50, zoom: 12 }, [[4.8, 52.3]], 9)).toEqual({ lon: 4.8, lat: 52.3, zoom: 12 });
	});
});

describe("Gaia live layer extent", () => {
	test("collects coordinates from points, lines and polygons", () => {
		const points = geometryPoints([
			{ geometry: { coordinates: [4, 52] } },
			{ geometry: { coordinates: [[5, 53], [6, 54]] } },
			{ geometry: { coordinates: [[[1, 1], [2, 1], [2, 2], [1, 1]]] } },
		]);
		expect(points).toEqual([[4, 52], [5, 53], [6, 54], [1, 1], [2, 1], [2, 2], [1, 1]]);
	});
	test("skips missing or malformed geometry", () => {
		expect(geometryPoints([{ geometry: { coordinates: "bad" } }, {}, { geometry: {} }])).toEqual([]);
		expect(geometryPoints(undefined)).toEqual([]);
	});
});
