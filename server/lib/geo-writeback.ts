type Point = [number, number];
const point = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90;
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const unique = (v: Point[]) => new Set(v.map((p) => p.join(","))).size;

export const geometryValue = (value: unknown, kind: string): Record<string, unknown> | undefined => {
	let input = value;
	if (typeof input === "string") {
		try { input = JSON.parse(input); } catch { return; }
	}
	if (!input || typeof input !== "object" || Array.isArray(input)) return;
	let v = input as Record<string, unknown>;
	if ("crs" in v) return;
	if (v.type === "geoPoint") {
		const coordinates = v.geoPoint as { longitude?: unknown; latitude?: unknown } | undefined;
		v = { type: "Point", coordinates: [coordinates?.longitude, coordinates?.latitude] };
	}
	if (v.type === "geoShape") v = v.geoShape as Record<string, unknown>;
	if (!v || typeof v !== "object" || "crs" in v) return;
	const c = v.coordinates;
	if (["GEOPOINT", "GEOHASH"].includes(kind.toUpperCase())) return v.type === "Point" && point(c) ? { type: "Point", coordinates: c } : undefined;
	if (v.type === "LineString" && Array.isArray(c) && c.every(point) && unique(c) >= 2) return { type: v.type, coordinates: c };
	if (v.type !== "Polygon" || !Array.isArray(c) || !c.length) return;
	for (const ring of c) {
		if (!Array.isArray(ring) || ring.length < 4 || !ring.every(point) || !same(ring[0], ring[ring.length - 1]) || unique(ring) < 3) return;
		if (ring.slice(1).some((p, i) => same(p, ring[i]))) return;
	}
	return { type: "Polygon", coordinates: c };
};
