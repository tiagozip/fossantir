import { type Obj, type ObjectType, pointOf } from "./api";
import { isMapDay, utcMapDay } from "./gaia-date";
import { objectGeometryOverlays } from "./gaia-object-geometry";

export type MapBounds = { west: number; south: number; east: number; north: number };
export type MapPolygon = [number, number][];
export type MapQuery = { objectType: string; start: string; end: string; title: string; rollingDays?: number; live?: boolean; radius?: { lon: number; lat: number; km: number }; bounds?: MapBounds; polygon?: MapPolygon; selectedKeys?: string[] };

export const mapQueryDraft = (query: MapQuery | undefined, defaultType: string, center: { lon: number; lat: number }) => ({
	objectType: query?.objectType ?? defaultType,
	start: query?.start ?? "",
	end: query?.end ?? "",
	title: query?.title ?? "",
	dateMode: query?.rollingDays ? "rolling" as const : "static" as const,
	rollingDays: query?.rollingDays ?? 7,
	live: query?.live ?? false,
	bounds: query?.bounds,
	polygon: query?.polygon,
	selectedKeys: query?.selectedKeys,
	radiusEnabled: !!query?.radius,
	lon: String(query?.radius?.lon ?? center.lon),
	lat: String(query?.radius?.lat ?? center.lat),
	km: String(query?.radius?.km ?? 5),
});

const pointInPolygonRing = (point: [number, number], polygon: MapPolygon) => {
	const origin = polygon[0][0];
	const unwrap = (lon: number) => origin + ((lon - origin + 540) % 360) - 180;
	const x = unwrap(point[0]);
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const xi = unwrap(polygon[i][0]);
		const xj = unwrap(polygon[j][0]);
		const yi = polygon[i][1];
		const yj = polygon[j][1];
		const cross = (x - xi) * (yj - yi) - (point[1] - yi) * (xj - xi);
		if (Math.abs(cross) < 1e-10 && x >= Math.min(xi, xj) && x <= Math.max(xi, xj) && point[1] >= Math.min(yi, yj) && point[1] <= Math.max(yi, yj)) return true;
		if ((yi > point[1]) !== (yj > point[1]) && x < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
};

const pointInPolygon = (point: [number, number], outer: MapPolygon, holes: readonly MapPolygon[] = []) =>
	pointInPolygonRing(point, outer) && !holes.some((hole) => pointInPolygonRing(point, hole));

const unwrapLon = (lon: number, origin: number) => origin + ((lon - origin + 540) % 360) - 180;

const orient2d = (a: [number, number], b: [number, number], c: [number, number]) =>
	Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));

const onSegment2d = (a: [number, number], b: [number, number], c: [number, number]) =>
	Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);

const segmentsCross = (a: [number, number], b: [number, number], c: [number, number], d: [number, number], origin: number) => {
	const ax = unwrapLon(a[0], origin);
	const bx = unwrapLon(b[0], ax);
	const cx = unwrapLon(c[0], (ax + bx) / 2);
	const dx = unwrapLon(d[0], cx);
	const pa: [number, number] = [ax, a[1]];
	const pb: [number, number] = [bx, b[1]];
	const pc: [number, number] = [cx, c[1]];
	const pd: [number, number] = [dx, d[1]];
	const abc = orient2d(pa, pb, pc);
	const abd = orient2d(pa, pb, pd);
	const cda = orient2d(pc, pd, pa);
	const cdb = orient2d(pc, pd, pb);
	if (abc * abd < 0 && cda * cdb < 0) return true;
	return (abc === 0 && onSegment2d(pa, pb, pc)) || (abd === 0 && onSegment2d(pa, pb, pd)) || (cda === 0 && onSegment2d(pc, pd, pa)) || (cdb === 0 && onSegment2d(pc, pd, pb));
};

const geometrySegments = (geometry: { kind: "point" | "line" | "polygon"; vertices: [number, number][]; holes?: [number, number][][] }) => {
	if (geometry.kind === "point") return [] as [[number, number], [number, number]][];
	const rings = geometry.kind === "polygon" ? [geometry.vertices, ...(geometry.holes ?? [])] : [geometry.vertices];
	return rings.flatMap((ring) => {
		const count = geometry.kind === "polygon" ? ring.length : ring.length - 1;
		return Array.from({ length: Math.max(0, count) }, (_, i) => [ring[i], ring[(i + 1) % ring.length]] as [[number, number], [number, number]]);
	});
};

const segmentWithinRadius = ([a, b]: [[number, number], [number, number]], center: { lon: number; lat: number; km: number }) => {
	const scale = Math.cos((center.lat * Math.PI) / 180);
	const aLon = unwrapLon(a[0], center.lon);
	const bLon = unwrapLon(b[0], aLon);
	const ax = (aLon - center.lon) * scale;
	const ay = a[1] - center.lat;
	const bx = (bLon - center.lon) * scale;
	const by = b[1] - center.lat;
	const dx = bx - ax;
	const dy = by - ay;
	const lenSq = dx * dx + dy * dy;
	const t = lenSq > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
	const lon = center.lon + (ax + t * dx) / (scale || 1);
	const lat = center.lat + ay + t * dy;
	return pointWithinRadius([lon, lat], center);
};

const objectGeometries = (object: Obj, types: readonly ObjectType[] = []) => {
	const overlays = objectGeometryOverlays([object], types).map((overlay) => overlay.geometry);
	if (overlays.length) return overlays;
	const point = pointOf(object);
	return point?.every(Number.isFinite) ? [{ kind: "point" as const, vertices: [point] }] : [];
};

const pointWithinRadius = (point: [number, number], center: { lon: number; lat: number; km: number }) => {
	const radians = Math.PI / 180;
	const a = Math.sin((point[1] - center.lat) * radians / 2) ** 2 + Math.cos(center.lat * radians) * Math.cos(point[1] * radians) * Math.sin((point[0] - center.lon) * radians / 2) ** 2;
	return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a))) <= center.km;
};

export const withinMapRadius = (object: Obj, center: { lon: number; lat: number; km: number }, types: readonly ObjectType[] = []) =>
	objectGeometries(object, types).some((geometry) =>
		geometry.vertices.some((point) => pointWithinRadius(point, center))
		|| geometrySegments(geometry).some((segment) => segmentWithinRadius(segment, center))
		|| (geometry.kind === "polygon" && pointInPolygon([center.lon, center.lat], geometry.vertices, geometry.holes)),
	);

export const validRadius = (value: unknown): MapQuery["radius"] => {
	if (!value || typeof value !== "object") return;
	const radius = value as Record<string, unknown>;
	if (typeof radius.lon !== "number" || !Number.isFinite(radius.lon) || Math.abs(radius.lon) > 180) return;
	if (typeof radius.lat !== "number" || !Number.isFinite(radius.lat) || Math.abs(radius.lat) > 90) return;
	if (typeof radius.km !== "number" || !Number.isFinite(radius.km) || radius.km <= 0) return;
	return { lon: radius.lon, lat: radius.lat, km: radius.km };
};

export const validMapBounds = (value: unknown): MapBounds | undefined => {
	if (!value || typeof value !== "object") return;
	const bounds = value as Record<string, unknown>;
	if (typeof bounds.west !== "number" || !Number.isFinite(bounds.west) || Math.abs(bounds.west) > 540) return;
	if (typeof bounds.east !== "number" || !Number.isFinite(bounds.east) || Math.abs(bounds.east) > 540 || bounds.east <= bounds.west) return;
	if (typeof bounds.south !== "number" || !Number.isFinite(bounds.south) || bounds.south < -90) return;
	if (typeof bounds.north !== "number" || !Number.isFinite(bounds.north) || bounds.north > 90 || bounds.north <= bounds.south) return;
	return { west: bounds.west, east: bounds.east, south: bounds.south, north: bounds.north };
};

const pointWithinBounds = ([lon, lat]: [number, number], bounds: MapBounds) =>
	lat >= bounds.south && lat <= bounds.north && [lon - 360, lon, lon + 360].some((longitude) => longitude >= bounds.west && longitude <= bounds.east);

export const withinMapBounds = (object: Obj, bounds: MapBounds, types: readonly ObjectType[] = []) => {
	const box: MapPolygon = [[bounds.west, bounds.south], [bounds.east, bounds.south], [bounds.east, bounds.north], [bounds.west, bounds.north]];
	const origin = (bounds.west + bounds.east) / 2;
	return objectGeometries(object, types).some((geometry) =>
		geometry.vertices.some((point) => pointWithinBounds(point, bounds))
		|| geometrySegments(geometry).some(([a, b]) => box.some((c, i) => segmentsCross(a, b, c, box[(i + 1) % box.length], origin)))
		|| (geometry.kind === "polygon" && pointInPolygon([bounds.west, bounds.south], geometry.vertices, geometry.holes)),
	);
};

export const validMapPolygon = (value: unknown): MapPolygon | undefined => {
	if (!Array.isArray(value) || value.length < 3 || !value.every((point) => Array.isArray(point) && point.length === 2 && point.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate)))) return;
	const polygon = value as MapPolygon;
	if (polygon.some(([lon, lat]) => Math.abs(lon) > 180 || Math.abs(lat) > 90)) return;
	const origin = polygon[0][0];
	const unwrap = (lon: number) => origin + ((lon - origin + 540) % 360) - 180;
	const area = polygon.reduce((sum, [lon, lat], index) => {
		const [nextLon, nextLat] = polygon[(index + 1) % polygon.length];
		return sum + unwrap(lon) * nextLat - unwrap(nextLon) * lat;
	}, 0);
	if (Math.abs(area) < 1e-10) return;
	return polygon;
};

export const withinMapPolygon = (object: Obj, polygon: MapPolygon, types: readonly ObjectType[] = []) =>
	objectGeometries(object, types).some((geometry) =>
		geometry.vertices.some((point) => pointInPolygonRing(point, polygon))
		|| geometrySegments(geometry).some(([a, b]) => polygon.some((c, i) => segmentsCross(a, b, c, polygon[(i + 1) % polygon.length], polygon[0][0])))
		|| (geometry.kind === "polygon" && polygon.some((point) => pointInPolygon(point, geometry.vertices, geometry.holes))),
	);

export const restoreMapQuery = (value: unknown): MapQuery | undefined => {
	if (!value || typeof value !== "object") return;
	const query = value as Record<string, unknown>;
	if (typeof query.objectType !== "string" || !query.objectType) return;
	if (typeof query.start !== "string" || typeof query.end !== "string") return;
	if ((query.start && !isMapDay(query.start)) || (query.end && !isMapDay(query.end))) return;
	if (query.start && query.end && query.start > query.end) return;
	const radius = validRadius(query.radius);
	if (query.radius !== undefined && !radius) return;
	const bounds = validMapBounds(query.bounds);
	if (query.bounds !== undefined && !bounds) return;
	const polygon = validMapPolygon(query.polygon);
	if (query.polygon !== undefined && !polygon) return;
	if (query.selectedKeys !== undefined && (!Array.isArray(query.selectedKeys) || !query.selectedKeys.every((key) => typeof key === "string" && !!key))) return;
	return {
		objectType: query.objectType,
		start: query.start,
		end: query.end,
		title: typeof query.title === "string" ? query.title : "Untitled search",
		rollingDays: typeof query.rollingDays === "number" && Number.isFinite(query.rollingDays) && query.rollingDays > 0 ? query.rollingDays : undefined,
		live: query.live === true,
		radius,
		bounds,
		polygon,
		selectedKeys: query.selectedKeys as string[] | undefined,
	};
};

export const selectedMapQueryKeys = (type: string, selected: Obj | undefined, saved: MapQuery | undefined) => {
	if (selected?.__apiName === type) return [String(selected.__primaryKey)];
	return saved?.objectType === type ? saved.selectedKeys : undefined;
};

export const queryLayerVisible = (type: ObjectType, query?: MapQuery) => !query || type.apiName === query.objectType;

export const matchesMapQuery = (object: Obj, query?: MapQuery, now = Date.now(), types: readonly ObjectType[] = []) => {
	if (!query) return true;
	if (object.__apiName !== query.objectType) return false;
	if (query.radius && !withinMapRadius(object, query.radius, types)) return false;
	if (query.bounds && !withinMapBounds(object, query.bounds, types)) return false;
	if (query.polygon && !withinMapPolygon(object, query.polygon, types)) return false;
	if (query.selectedKeys && !query.selectedKeys.includes(String(object.__primaryKey))) return false;
	const value = object.date ?? object.timestamp ?? object.time;
	if (query.rollingDays) {
		const time = typeof value === "string" ? Date.parse(value) : Number.NaN;
		return time >= now - query.rollingDays * 86_400_000 && time <= now;
	}
	if (!query.start && !query.end) return true;
	const date = utcMapDay(value);
	if (!date) return false;
	return (!query.start || date >= query.start) && (!query.end || date <= query.end);
};
