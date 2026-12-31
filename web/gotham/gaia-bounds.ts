import type { View } from "./map-view";

export const fitMapPoints = (points: [number, number][], viewport?: { width: number; height: number }): View | undefined => {
	const valid = points.filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90);
	if (!valid.length) return;
	const lons = valid.map(([lon]) => ((lon % 360) + 360) % 360).sort((a, b) => a - b);
	let widest = -1;
	let after = 0;
	for (let i = 0; i < lons.length; i++) {
		const gap = (lons[(i + 1) % lons.length] + (i + 1 === lons.length ? 360 : 0)) - lons[i];
		if (gap > widest) { widest = gap; after = (i + 1) % lons.length; }
	}
	const spanLon = Math.max(0, 360 - widest);
	const midpoint = lons[after] + spanLon / 2;
	const lon = ((midpoint + 180) % 360 + 360) % 360 - 180;
	const lats = valid.map(([, lat]) => lat);
	const lat = (Math.max(...lats) + Math.min(...lats)) / 2;
	const span = Math.max(spanLon, (Math.max(...lats) - Math.min(...lats)) * 1.6, 0.01);
	const zoom = Math.max(1, Math.min(16, Math.log2(360 / span) + 1.2));
	if (!viewport || !(viewport.width > 0 && viewport.height > 0)) return { lon, lat, zoom };
	const mercator = (value: number) => Math.asinh(Math.tan(Math.max(-85, Math.min(85, value)) * Math.PI / 180)) / (2 * Math.PI);
	const spanY = 2 * Math.max(...lats.map(value => Math.abs(mercator(value) - mercator(lat))));
	const widthLimit = spanLon ? Math.log2(0.9 * viewport.width / (256 * spanLon / 360)) : Number.POSITIVE_INFINITY;
	const heightLimit = spanY ? Math.log2(0.9 * viewport.height / (256 * spanY)) : Number.POSITIVE_INFINITY;
	return { lon, lat, zoom: Math.max(1, Math.min(zoom, widthLimit, heightLimit)) };
};

export const focusObjectView = (
	current: View,
	vertices: [number, number][],
	zoom?: number,
	viewport?: { width: number; height: number },
): View | undefined => {
	if (vertices.length === 1) {
		const [lon, lat] = vertices[0];
		if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) return;
		return { lon, lat, zoom: zoom ? Math.max(current.zoom, zoom) : current.zoom };
	}
	const fitted = fitMapPoints(vertices, viewport);
	if (!fitted) return;
	return zoom ? fitted : { lon: fitted.lon, lat: fitted.lat, zoom: current.zoom };
};

const flatten = (value: unknown, out: [number, number][]) => {
	if (!Array.isArray(value)) return;
	if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
		out.push([value[0], value[1]]);
		return;
	}
	for (const item of value) flatten(item, out);
};

export const geometryPoints = (features: { geometry?: { coordinates?: unknown } }[] | undefined): [number, number][] => {
	const out: [number, number][] = [];
	for (const feature of features ?? []) flatten(feature.geometry?.coordinates, out);
	return out;
};
