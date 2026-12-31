import type { Obj } from "./api";

type ObjectPage = { data: Obj[]; nextPageToken?: string | null };

export const listCatalogObjects = async (type: string, request = fetch, signal?: AbortSignal) => {
	const objects: Obj[] = [];
	const seen = new Set<string>();
	let token: string | undefined;
	for (;;) {
		const params = new URLSearchParams({ pageSize: "500" });
		if (token) params.set("pageToken", token);
		const response = await request(`/api/v2/ontologies/fossantir/objects/${encodeURIComponent(type)}?${params}`, { credentials: "same-origin", signal });
		if (response.status === 404 && !token) return objects;
		if (!response.ok) throw new Error(`Could not load ${type}: ${response.status}`);
		const page = await response.json() as ObjectPage;
		if (!Array.isArray(page?.data)) throw new Error(`Invalid object page for ${type}`);
		objects.push(...page.data);
		if (!page.nextPageToken) return objects;
		if (seen.has(page.nextPageToken)) throw new Error(`Repeated page token for ${type}`);
		seen.add(page.nextPageToken);
		token = page.nextPageToken;
	}
};

export const loadCatalog = async <T>(
	fetchStores: () => Promise<T>,
	fetchProducts: () => Promise<T>,
	fetchOrders: () => Promise<T>,
	isActive: () => boolean,
	onReady: (stores: T, products: T, orders: T) => void,
	onError: () => void,
) => {
	try {
		const [stores, products, orders] = await Promise.all([fetchStores(), fetchProducts(), fetchOrders()]);
		if (isActive()) onReady(stores, products, orders);
	} catch {
		if (isActive()) onError();
	}
};
