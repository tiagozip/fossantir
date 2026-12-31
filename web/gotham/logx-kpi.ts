export const scopedStoreCount = (filtering: boolean, total: number, stockStoreIds: readonly string[], shipmentStoreIds: readonly string[]) => {
	if (!filtering) return total;
	return new Set([...stockStoreIds, ...shipmentStoreIds]).size;
};
