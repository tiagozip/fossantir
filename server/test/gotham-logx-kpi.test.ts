import { expect, test } from "bun:test";
import { scopedStoreCount } from "../../web/gotham/logx-kpi";

test("the Stores counter shows the whole catalog while no filter is active", () => {
	expect(scopedStoreCount(false, 12, ["a"], ["a"])).toBe(12);
	expect(scopedStoreCount(false, 0, [], [])).toBe(0);
});

test("filtering narrows the Stores counter to stores with visible rows or shipments", () => {
	expect(scopedStoreCount(true, 12, ["a", "a", "b"], ["b"])).toBe(2);
	expect(scopedStoreCount(true, 12, [], ["c"])).toBe(1);
	expect(scopedStoreCount(true, 12, ["d"], [])).toBe(1);
	expect(scopedStoreCount(true, 12, [], [])).toBe(0);
});
