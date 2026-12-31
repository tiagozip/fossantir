import type { Obj } from "./api";

type ObjectPage = { data: Obj[]; nextPageToken?: string | null };

export const loadMapObjects = async (type: string, request = fetch, signal?: AbortSignal): Promise<Obj[]> => {
	const items: Obj[] = [];
	const seen = new Set<string>();
	let token: string | undefined;
	for (;;) {
		const params = new URLSearchParams({ pageSize: "500" });
		if (token) params.set("pageToken", token);
		const response = await request(`/api/v2/ontologies/fossantir/objects/${encodeURIComponent(type)}?${params}`, { credentials: "same-origin", signal });
		if (!response.ok) throw new Error(`Could not load ${type}: ${response.status}`);
		const page = await response.json() as ObjectPage;
		if (!Array.isArray(page?.data)) throw new Error(`Invalid object page for ${type}`);
		items.push(...page.data);
		if (!page.nextPageToken) return items;
		if (seen.has(page.nextPageToken)) throw new Error(`Repeated page token for ${type}`);
		seen.add(page.nextPageToken);
		token = page.nextPageToken;
	}
};
