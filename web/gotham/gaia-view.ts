import type { View } from "./map-view";

export const restoreMapView = (value: unknown): View | undefined => {
	if (!value || typeof value !== "object") return;
	const view = value as Record<string, unknown>;
	if (typeof view.lon !== "number" || !Number.isFinite(view.lon)) return;
	if (typeof view.lat !== "number" || !Number.isFinite(view.lat) || Math.abs(view.lat) > 90) return;
	if (typeof view.zoom !== "number" || !Number.isFinite(view.zoom) || view.zoom < -1 || view.zoom > 22) return;
	return { lon: ((view.lon + 180) % 360 + 360) % 360 - 180, lat: view.lat, zoom: view.zoom };
};
