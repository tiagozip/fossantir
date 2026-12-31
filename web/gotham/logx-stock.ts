export const pendingStockCounts = (
	shipments: { orderId: string; storeId: string; stage: string }[],
	orders: { __primaryKey: unknown; product_id?: unknown }[],
) => {
	const products = new Map(orders.filter((order) => order.product_id !== undefined && order.product_id !== null).map((order) => [String(order.__primaryKey), String(order.product_id)]));
	const counts = new Map<string, number>();
	for (const shipment of shipments) {
		if (shipment.stage === "Delivered") continue;
		const product = products.get(shipment.orderId);
		if (product === undefined) continue;
		const key = JSON.stringify([shipment.storeId, product]);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return (store: unknown, product: unknown) => counts.get(JSON.stringify([String(store), String(product)])) ?? 0;
};

export type StockSortKey = "store" | "product" | "category" | "level" | "reorder" | "status";
export type StockSort = { key: StockSortKey; descending: boolean };
type StockRow = { store: Record<string, unknown>; product: Record<string, unknown>; level: number; reorder: number };

const text = (value: unknown) => (typeof value === "string" ? value : value === undefined || value === null ? "" : String(value));
const sortValue = (row: StockRow, key: StockSortKey): string | number => {
	if (key === "store") return text(row.store.city);
	if (key === "product") return text(row.product.name);
	if (key === "category") return text(row.product.category).trim() || "Unknown";
	if (key === "level") return row.level;
	if (key === "reorder") return row.reorder;
	return row.level < row.reorder ? 0 : 1;
};

export const nextStockSort = (current: StockSort | undefined, key: StockSortKey): StockSort | undefined => {
	if (current?.key !== key) return { key, descending: false };
	return current.descending ? undefined : { key, descending: true };
};

export const sortStock = <T extends StockRow>(rows: T[], sort: StockSort | undefined) => {
	if (!sort) return rows;
	const direction = sort.descending ? -1 : 1;
	return rows
		.map((row, index) => ({ row, index, value: sortValue(row, sort.key) }))
		.sort((a, b) => {
			const order = typeof a.value === "number" && typeof b.value === "number" ? a.value - b.value : text(a.value).localeCompare(text(b.value), undefined, { numeric: true, sensitivity: "base" });
			return order * direction || a.index - b.index;
		})
		.map((entry) => entry.row);
};
