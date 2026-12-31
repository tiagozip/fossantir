import type { View } from "./map-view";
import { restoreMapView } from "./gaia-view";

export type MapBookmark = { id: string; name: string; view: View };

export const readMapBookmarks = (raw: string | null): MapBookmark[] => {
	try {
		const values = JSON.parse(raw ?? "[]");
		if (!Array.isArray(values)) return [];
		return values.flatMap((value, index) => {
			if (!value || typeof value.name !== "string") return [];
			const view = restoreMapView(value.view);
			if (!view) return [];
			return [{ id: typeof value.id === "string" ? value.id : `legacy-${index}`, name: value.name, view }];
		});
	} catch {
		return [];
	}
};

export const addMapBookmark = (bookmarks: MapBookmark[], view: View): MapBookmark[] => {
	const existing = bookmarks.find((item) => item.view.lon === view.lon && item.view.lat === view.lat && item.view.zoom === view.zoom);
	if (existing) return bookmarks;
	return [...bookmarks, { id: crypto.randomUUID(), name: `${view.lat.toFixed(2)}, ${view.lon.toFixed(2)}`, view: { ...view } }];
};
