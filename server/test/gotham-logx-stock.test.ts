import { expect, test } from "bun:test";
import { pendingStockCounts } from "../../web/gotham/logx-stock";

test("pending stock counts open shipments by store and product", () => {
	const pending = pendingStockCounts(
		[
			{ orderId: "1", storeId: "west", stage: "Ordered" },
			{ orderId: "2", storeId: "west", stage: "In transit" },
			{ orderId: "3", storeId: "west", stage: "Delivered" },
			{ orderId: "4", storeId: "east", stage: "Packed" },
			{ orderId: "missing", storeId: "west", stage: "Packed" },
		],
		[
			{ __primaryKey: "1", product_id: "widget" },
			{ __primaryKey: "2", product_id: "widget" },
			{ __primaryKey: "3", product_id: "widget" },
			{ __primaryKey: "4", product_id: "widget" },
		],
	);
	expect(pending("west", "widget")).toBe(2);
	expect(pending("east", "widget")).toBe(1);
	expect(pending("west", "missing")).toBe(0);
});

test("pending stock keys do not collide on separators", () => {
	const pending = pendingStockCounts(
		[
			{ orderId: "one", storeId: "a:b", stage: "Packed" },
			{ orderId: "two", storeId: "a", stage: "Delivered" },
		],
		[
			{ __primaryKey: "one", product_id: "c" },
			{ __primaryKey: "two", product_id: "b:c" },
		],
	);
	expect(pending("a:b", "c")).toBe(1);
	expect(pending("a", "b:c")).toBe(0);
});
