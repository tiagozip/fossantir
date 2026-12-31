import { expect, test } from "bun:test";
import { lowStockShipmentIds } from "../../web/gotham/logx-filters";

test("low stock finds orders whose product is low at their assigned store", () => {
	const shipments = [
		{ orderId: "a", storeId: "west" },
		{ orderId: "b", storeId: "west" },
		{ orderId: "c", storeId: "east" },
	];
	const orders = [
		{ __primaryKey: "a", product_id: "widget" },
		{ __primaryKey: "b", product_id: "bolt" },
		{ __primaryKey: "c", product_id: "widget" },
	];
	const stock = [
		{ store: { __primaryKey: "west" }, product: { __primaryKey: "widget" }, level: 2, reorder: 5 },
		{ store: { __primaryKey: "west" }, product: { __primaryKey: "bolt" }, level: 8, reorder: 5 },
		{ store: { __primaryKey: "east" }, product: { __primaryKey: "widget" }, level: 9, reorder: 5 },
	];
	expect([...lowStockShipmentIds(shipments, orders, stock)]).toEqual(["a"]);
});

test("low-stock matching keeps store and product keys distinct", () => {
	const shipments = [
		{ orderId: "actual", storeId: "a:b" },
		{ orderId: "collision", storeId: "a" },
		{ orderId: "missing", storeId: "a:b" },
	];
	const orders = [
		{ __primaryKey: "actual", product_id: "c" },
		{ __primaryKey: "collision", product_id: "b:c" },
		{ __primaryKey: "missing" },
	];
	const stock = [
		{ store: { __primaryKey: "a:b" }, product: { __primaryKey: "c" }, level: 1, reorder: 2 },
		{ store: { __primaryKey: "a:b" }, product: { __primaryKey: "undefined" }, level: 1, reorder: 2 },
	];
	expect([...lowStockShipmentIds(shipments, orders, stock)]).toEqual(["actual"]);
});
