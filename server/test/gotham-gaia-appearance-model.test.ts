import { describe, expect, test } from "bun:test";
import { appearanceLabel, restoreMapLayerAppearances } from "../../web/gotham/gaia-appearance-model";

describe("Gaia layer appearance", () => {
	test("restores saved appearances by layer type without inventing styles for legacy layers", () => {
		const appearance = { symbol: "cube", size: 24, labels: ["name", "code"] };
		const restored = restoreMapLayerAppearances([
			{ type: "airports", appearance },
			{ type: "ports", appearance: { symbol: "square", labels: [] } },
			{ type: "legacy", visible: true },
		]);
		expect(restored).toEqual({ airports: appearance, ports: { symbol: "square", labels: [] } });
		expect(restored.airports.labels).not.toBe(appearance.labels);
		expect(restoreMapLayerAppearances(undefined)).toEqual({});
	});

	test("omits invalid entries and normalizes fields independently", () => {
		const restored = restoreMapLayerAppearances([
			null,
			{ type: "", appearance: {} },
			{ type: 1, appearance: {} },
			{ type: "array", appearance: [] },
			{ type: "string", appearance: "circle" },
			{ type: "airports", appearance: { symbol: "other", size: "24", labels: ["code", 3, "", " ", "code", "name"] } },
			{ type: "ports", appearance: {} },
		]);
		expect(restored).toEqual({ airports: { symbol: "default", labels: ["code", "name"] }, ports: { symbol: "default", labels: [] } });
	});

	test("only restores finite marker diameters in the inclusive pixel range", () => {
		for (const size of [4, 10.5, 40]) {
			expect(restoreMapLayerAppearances([{ type: "place", appearance: { size } }]).place.size).toBe(size);
		}
		for (const size of [3.99, 40.01, Number.NaN, Number.POSITIVE_INFINITY, null, "16"]) {
			expect(restoreMapLayerAppearances([{ type: "place", appearance: { size } }]).place).toEqual({ symbol: "default", labels: [] });
		}
	});

	test("supports layer keys that overlap object prototype names", () => {
		const restored = restoreMapLayerAppearances([{ type: "__proto__", appearance: { symbol: "cube" } }]);
		expect(restored.__proto__).toEqual({ symbol: "cube", labels: [] });
		expect(Object.hasOwn(restored, "toString")).toBe(false);
	});

	test("builds labels in configured order and skips missing or unsupported values", () => {
		const object = Object.assign(Object.create({ inherited: "not a property" }), {
			name: "  Airport ", code: "AMS", count: 0, closed: false, missing: null, empty: " ", location: { lat: 52, lon: 4 }, aliases: ["A", null, "B", false],
		});
		const labels = ["code", "location", "name", "inherited", "count", "empty", "missing", "absent", "closed", "aliases"];
		expect(appearanceLabel(object, { symbol: "cube", labels })).toBe("AMS · Airport · 0 · false · A, B, false");
		expect(appearanceLabel(object, { symbol: "circle", labels: [] })).toBe("");
		expect(appearanceLabel(object)).toBe("");
	});
});
