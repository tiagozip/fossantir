import { describe, expect, test } from "bun:test";
import { toggleTreeExpansion, treeExpansion } from "../../web/gotham/gaia-tree";

describe("Gaia layer tree expansion", () => {
	test("keeps independent normal expansion and search-collapse state", () => {
		const expanded = toggleTreeExpansion(new Set(), "flights");
		const collapsed = toggleTreeExpansion(new Set(), "airports");
		expect(treeExpansion(expanded, "", collapsed, "flights")).toBe(true);
		expect(treeExpansion(expanded, "", collapsed, "airports")).toBe(false);
		expect(treeExpansion(expanded, "AMS", collapsed, "airports")).toBe(false);
		expect(treeExpansion(expanded, "AMS", collapsed, "flights")).toBe(true);
		expect(treeExpansion(expanded, "AMS", toggleTreeExpansion(collapsed, "airports"), "airports")).toBe(true);
		expect(treeExpansion(expanded, "", new Set(), "flights")).toBe(true);
	});
});
