import { expect, test } from "bun:test";
import { nextStockSort, sortStock } from "../../web/gotham/logx-stock";

const row = (city: string, name: string, level: number, reorder = 10, category?: string) => ({ store: { city }, product: { name, category }, level, reorder });

test("stock sort cycles ascending, descending and off", () => {
	const first = nextStockSort(undefined, "level");
	expect(first).toEqual({ key: "level", descending: false });
	const second = nextStockSort(first, "level");
	expect(second).toEqual({ key: "level", descending: true });
	expect(nextStockSort(second, "level")).toBeUndefined();
	expect(nextStockSort(second, "store")).toEqual({ key: "store", descending: false });
});

test("stock rows sort by number, text, status and keep input order for ties", () => {
	const rows = [row("Porto", "Tent", 30), row("Lisbon", "Backpack", 5), row("Lisbon", "Stove", 5), row("Faro", "Boots", 12, 10, "Shoes")];
	expect(sortStock(rows, undefined)).toBe(rows);
	expect(sortStock(rows, { key: "level", descending: false }).map((r) => r.product.name)).toEqual(["Backpack", "Stove", "Boots", "Tent"]);
	expect(sortStock(rows, { key: "level", descending: true }).map((r) => r.product.name)).toEqual(["Tent", "Boots", "Backpack", "Stove"]);
	expect(sortStock(rows, { key: "store", descending: false }).map((r) => r.store.city)).toEqual(["Faro", "Lisbon", "Lisbon", "Porto"]);
	expect(sortStock(rows, { key: "status", descending: false }).map((r) => r.product.name)).toEqual(["Backpack", "Stove", "Tent", "Boots"]);
	expect(sortStock(rows, { key: "category", descending: false }).map((r) => r.product.name)).toEqual(["Boots", "Tent", "Backpack", "Stove"]);
	expect(rows[0].product.name).toBe("Tent");
});
