import { describe, expect, test } from "bun:test";
import { restoreSavedFilters } from "../../web/gotham/gaia-filters";

describe("Gaia saved filters", () => {
	test("restores date ranges and facet selections across a saved-map round trip", () => {
		const filters = { range: ["2026-10-25", "2026-10-25"], days: ["2026-10-24", "2026-10-26"], facets: { country: ["NL", "GB"] } };
		expect(restoreSavedFilters(JSON.parse(JSON.stringify(filters)))).toEqual(filters);
	});
	test("resets missing legacy filters and excludes malformed values", () => {
		expect(restoreSavedFilters(undefined)).toEqual({ facets: {} });
		expect(restoreSavedFilters({ range: ["b", "a"], days: [1, 2], facets: { good: ["a"], bad: [7] } })).toEqual({ range: undefined, days: undefined, facets: { good: ["a"] } });
		expect(restoreSavedFilters({ range: ["2025-02-30", "2025-03-01"], facets: [] }).range).toBeUndefined();
		expect(restoreSavedFilters({ facets: [] }).facets).toEqual({});
	});
});
