export const lowStockShipmentIds = (
	shipments: { orderId: string; storeId: string }[],
	orders: { __primaryKey: unknown; product_id?: unknown }[],
	stock: { store: { __primaryKey: unknown }; product: { __primaryKey: unknown }; level: number; reorder: number }[],
) => {
	const key = (store: unknown, product: unknown) => JSON.stringify([String(store), String(product)]);
	const low = new Set(stock.filter((row) => row.level < row.reorder).map((row) => key(row.store.__primaryKey, row.product.__primaryKey)));
	const products = new Map(orders.filter((order) => order.product_id !== undefined && order.product_id !== null).map((order) => [String(order.__primaryKey), String(order.product_id)]));
	return new Set(shipments.filter((shipment) => products.has(shipment.orderId) && low.has(key(shipment.storeId, products.get(shipment.orderId)))).map((shipment) => shipment.orderId));
};
