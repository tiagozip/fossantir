import { parseCsv } from "./csv";
import { cleanOmm, type Omm, parseTle } from "./gotham-orbits";

export type Geometry =
	| { type: "Point"; coordinates: [number, number] }
	| { type: "MultiPoint" | "LineString"; coordinates: [number, number][] }
	| { type: "MultiLineString" | "Polygon"; coordinates: [number, number][][] }
	| { type: "MultiPolygon"; coordinates: [number, number][][][] };

export type LiveFeature = {
	id: string;
	name?: string;
	geometry: Geometry;
	alt?: number;
	track?: number;
	speed?: number;
	source: string;
	props?: Record<string, unknown>;
};

export type Aircraft = { hex: string; callsign?: string; lat: number; lon: number; alt?: number; track?: number; speed?: number; source: string };

export const MAX_FEATURES = 20_000;

const finite = (value: unknown) => {
	if (value === null || value === undefined || value === "") return undefined;
	const n = Number(value);
	return Number.isFinite(n) ? n : undefined;
};

const validPoint = (lat?: number, lon?: number) => lat !== undefined && lon !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

export const aircraftFeature = (a: Aircraft): LiveFeature => ({
	id: a.hex,
	name: a.callsign,
	geometry: { type: "Point", coordinates: [a.lon, a.lat] },
	alt: a.alt,
	track: a.track,
	speed: a.speed,
	source: a.source,
	props: { hex: a.hex, callsign: a.callsign },
});

export const normalizeReadsb = (input: unknown, source: string): Aircraft[] => {
	const body = (input ?? {}) as { aircraft?: unknown; ac?: unknown };
	const list = Array.isArray(body.aircraft) ? body.aircraft : Array.isArray(body.ac) ? body.ac : [];
	const out: Aircraft[] = [];
	for (const raw of list as Record<string, unknown>[]) {
		const lat = finite(raw.lat ?? (raw.lastPosition as Record<string, unknown> | undefined)?.lat);
		const lon = finite(raw.lon ?? (raw.lastPosition as Record<string, unknown> | undefined)?.lon);
		const hex = String(raw.hex ?? "").trim().toLowerCase();
		if (!hex || !validPoint(lat, lon)) continue;
		const feet = raw.alt_baro === "ground" ? 0 : finite(raw.alt_baro ?? raw.alt_geom);
		const callsign = String(raw.flight ?? "").trim();
		out.push({
			hex,
			callsign: callsign || undefined,
			lat: lat as number,
			lon: lon as number,
			alt: feet === undefined ? undefined : Math.round(feet * 0.3048),
			track: finite(raw.track ?? raw.true_heading),
			speed: finite(raw.gs),
			source,
		});
		if (out.length >= MAX_FEATURES) break;
	}
	return out;
};

export const normalizeOpenSky = (input: unknown, source = "opensky"): Aircraft[] => {
	const states = (input as { states?: unknown })?.states;
	if (!Array.isArray(states)) return [];
	const out: Aircraft[] = [];
	for (const s of states as unknown[][]) {
		if (!Array.isArray(s)) continue;
		const lon = finite(s[5]);
		const lat = finite(s[6]);
		const hex = String(s[0] ?? "").trim().toLowerCase();
		if (!hex || !validPoint(lat, lon)) continue;
		const meters = s[8] === true ? 0 : finite(s[13] ?? s[7]);
		const velocity = finite(s[9]);
		const callsign = String(s[1] ?? "").trim();
		out.push({
			hex,
			callsign: callsign || undefined,
			lat: lat as number,
			lon: lon as number,
			alt: meters === undefined ? undefined : Math.round(meters),
			track: finite(s[10]),
			speed: velocity === undefined ? undefined : Math.round(velocity * 1.943844 * 10) / 10,
			source,
		});
		if (out.length >= MAX_FEATURES) break;
	}
	return out;
};

const geometryTypes = new Set(["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"]);

const validCoords = (value: unknown, depth: number): boolean => {
	if (!Array.isArray(value)) return false;
	if (depth === 0) return value.length >= 2 && validPoint(finite(value[1]), finite(value[0]));
	return value.length > 0 && value.every((v) => validCoords(v, depth - 1));
};

const depthOf: Record<string, number> = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };

const stripAlt = (value: unknown, depth: number): unknown => (depth === 0 ? [Number((value as number[])[0]), Number((value as number[])[1])] : (value as unknown[]).map((v) => stripAlt(v, depth - 1)));

const cleanGeometry = (raw: unknown): Geometry | undefined => {
	const g = raw as { type?: string; coordinates?: unknown } | null;
	if (!g?.type || !geometryTypes.has(g.type)) return undefined;
	const depth = depthOf[g.type];
	if (!validCoords(g.coordinates, depth)) return undefined;
	return { type: g.type, coordinates: stripAlt(g.coordinates, depth) } as Geometry;
};

const scalarProps = (props: unknown) =>
	Object.fromEntries(
		Object.entries((props && typeof props === "object" ? props : {}) as Record<string, unknown>)
			.filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v))
			.slice(0, 50),
	);

export const normalizeGeoJson = (input: unknown, source: string): LiveFeature[] => {
	const body = input as { type?: string; features?: unknown[]; geometry?: unknown } | null;
	const features = body?.type === "FeatureCollection" && Array.isArray(body.features) ? body.features : body?.type === "Feature" ? [body] : body && geometryTypes.has(String(body.type)) ? [{ type: "Feature", geometry: body }] : [];
	const out: LiveFeature[] = [];
	features.forEach((raw, i) => {
		if (out.length >= MAX_FEATURES) return;
		const f = raw as { id?: unknown; geometry?: unknown; properties?: Record<string, unknown> };
		const geometry = cleanGeometry(f.geometry);
		if (!geometry) return;
		const props = scalarProps(f.properties);
		const name = props.name ?? props.title ?? props.label;
		out.push({ id: String(f.id ?? props.id ?? i), name: name === undefined || name === null ? undefined : String(name), geometry, source, props, alt: finite(props.alt ?? props.altitude) });
	});
	return out;
};

const latKeys = ["lat", "latitude", "y"];
const lonKeys = ["lon", "lng", "long", "longitude", "x"];

export const normalizeCsv = (text: string, source: string): LiveFeature[] => {
	const rows = parseCsv(text);
	const [header, ...body] = rows;
	if (!header) return [];
	const keys = header.map((h) => h.trim().toLowerCase());
	const latAt = keys.findIndex((k) => latKeys.includes(k));
	const lonAt = keys.findIndex((k) => lonKeys.includes(k));
	if (latAt < 0 || lonAt < 0) return [];
	const nameAt = keys.findIndex((k) => ["name", "title", "label"].includes(k));
	const idAt = keys.indexOf("id");
	const out: LiveFeature[] = [];
	body.forEach((row, i) => {
		if (out.length >= MAX_FEATURES) return;
		const lat = finite(row[latAt]);
		const lon = finite(row[lonAt]);
		if (!validPoint(lat, lon)) return;
		const props = Object.fromEntries(header.slice(0, 50).map((h, j) => [h.trim(), row[j] ?? ""]));
		out.push({ id: idAt >= 0 && row[idAt] ? row[idAt] : String(i), name: nameAt >= 0 ? row[nameAt] : undefined, geometry: { type: "Point", coordinates: [lon as number, lat as number] }, source, props });
	});
	return out;
};

export const normalizeOrbits = (text: string): Omm[] => {
	const trimmed = text.trimStart();
	if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
		const parsed = JSON.parse(trimmed) as unknown;
		const list = Array.isArray(parsed) ? parsed : [parsed];
		return list.map(cleanOmm).filter((o): o is Omm => !!o).slice(0, MAX_FEATURES);
	}
	return parseTle(text).slice(0, MAX_FEATURES);
};
