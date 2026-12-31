import { expect, test } from "bun:test";
import { mapStoreLabel } from "../../web/gotham/logx-labels";

test("map store labels remain compact without splitting Unicode characters", () => {
	expect(mapStoreLabel("Lisbon")).toBe("Lisbon");
	expect(mapStoreLabel("A😀B😀C", 4)).toBe("A😀B…");
	expect(mapStoreLabel("A👨‍👩‍👧‍👦BC", 3)).toBe("A👨‍👩‍👧‍👦…");
	expect(mapStoreLabel("Ae\u0301BC", 3)).toBe("Ae\u0301…");
	expect(Array.from(mapStoreLabel("City name ".repeat(20))).length).toBe(24);
});
