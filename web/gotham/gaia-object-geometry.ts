import type { Obj, ObjectType } from "./api";

export type GeometryVertex = [number, number];
export type EditableGeometry = { kind: "point" | "line" | "polygon"; vertices: GeometryVertex[]; holes?: GeometryVertex[][] };
export type GeoJSONGeometry =
	| { type: "Point"; coordinates: GeometryVertex }
	| { type: "LineString"; coordinates: GeometryVertex[] }
	| { type: "Polygon"; coordinates: GeometryVertex[][] };
export type ObjectGeometryOverlay = { id: string; object: Obj; property?: string; geometry: EditableGeometry };

export const isGeometryVertex = (value: unknown): value is GeometryVertex => Array.isArray(value)
	&& value.length === 2 && Number.isFinite(value[0]) && Number.isFinite(value[1])
	&& Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;

const sameVertex = (a: GeometryVertex, b: GeometryVertex) => a[0] === b[0] && a[1] === b[1];
const validVertices = (value: unknown): value is GeometryVertex[] => Array.isArray(value) && Array.from(value).every(isGeometryVertex);
const distinctVertices = (vertices: GeometryVertex[]) => new Set(vertices.map(([lon, lat]) => `${lon},${lat}`)).size;
const copyVertices = (vertices: GeometryVertex[]): GeometryVertex[] => vertices.map(([lon, lat]) => [lon, lat]);

export const validateObjectGeometry = ({ kind, vertices, holes }: EditableGeometry): string | undefined => {
	if (!validVertices(vertices)) return "Each vertex needs a longitude from −180 to 180 and a latitude from −90 to 90.";
	if (kind !== "polygon" && holes !== undefined) return "Only polygons can have holes.";
	if (kind === "point") return vertices.length === 1 ? undefined : "A point needs exactly one vertex.";
	if (kind === "line") return distinctVertices(vertices) >= 2 ? undefined : "A line needs at least two distinct vertices.";
	if (kind !== "polygon") return "Unsupported geometry type.";
	if (holes !== undefined && !Array.isArray(holes)) return "Polygon holes must be rings.";
	for (const ring of [vertices, ...(holes ?? [])]) {
		if (!validVertices(ring)) return "Each polygon vertex needs a valid longitude and latitude.";
		if (distinctVertices(ring) < 3) return "Each polygon ring needs at least three distinct vertices.";
		if (ring.some((vertex, i) => sameVertex(vertex, ring[(i + 1) % ring.length]))) return "Polygon rings cannot have consecutive identical vertices or repeat the closing vertex.";
	}
};

const orientation = (a: GeometryVertex, b: GeometryVertex, c: GeometryVertex) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const onSegment = (a: GeometryVertex, b: GeometryVertex, c: GeometryVertex) => Math.min(a[0], b[0]) <= c[0] && c[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= c[1] && c[1] <= Math.max(a[1], b[1]);
const segmentsIntersect = (a: GeometryVertex, b: GeometryVertex, c: GeometryVertex, d: GeometryVertex) => {
	const abc = orientation(a, b, c);
	const abd = orientation(a, b, d);
	const cda = orientation(c, d, a);
	const cdb = orientation(c, d, b);
	if (abc * abd < 0 && cda * cdb < 0) return true;
	return (abc === 0 && onSegment(a, b, c)) || (abd === 0 && onSegment(a, b, d)) || (cda === 0 && onSegment(c, d, a)) || (cdb === 0 && onSegment(c, d, b));
};
const ringsIntersect = (first: GeometryVertex[], second: GeometryVertex[], same: boolean) => {
	for (let i = 0; i < first.length; i++) {
		for (let j = same ? i + 1 : 0; j < second.length; j++) {
			if (same && (j === i + 1 || (i === 0 && j === first.length - 1))) continue;
			if (segmentsIntersect(first[i], first[(i + 1) % first.length], second[j], second[(j + 1) % second.length])) return true;
		}
	}
	return false;
};
const pointInRing = ([lon, lat]: GeometryVertex, ring: GeometryVertex[]) => {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [lonA, latA] = ring[i];
		const [lonB, latB] = ring[j];
		if ((latA > lat) !== (latB > lat) && lon < ((lonB - lonA) * (lat - latA)) / (latB - latA) + lonA) inside = !inside;
	}
	return inside;
};

export const validateObjectGeometryForCreate = (geometry: EditableGeometry): string | undefined => {
	const error = validateObjectGeometry(geometry);
	if (error) return error;
	if (geometry.kind === "point") return;
	const rings = [geometry.vertices, ...(geometry.holes ?? [])];
	for (const ring of rings) {
		const edgeCount = geometry.kind === "polygon" ? ring.length : ring.length - 1;
		for (let i = 0; i < edgeCount; i++) {
			if (Math.abs(ring[i][0] - ring[(i + 1) % ring.length][0]) > 180) return "Object geometry cannot cross the antimeridian.";
		}
		if (geometry.kind === "polygon") {
			const [originLon, originLat] = ring[0];
			let twiceArea = 0;
			for (let i = 1; i < ring.length - 1; i++) {
				const [lonA, latA] = ring[i];
				const [lonB, latB] = ring[i + 1];
				twiceArea += (lonA - originLon) * (latB - originLat) - (lonB - originLon) * (latA - originLat);
			}
			if (twiceArea === 0) return "Polygon rings must enclose a non-zero area.";
		}
	}
	if (geometry.kind !== "polygon") return;
	for (let a = 0; a < rings.length; a++) {
		for (let b = a; b < rings.length; b++) {
			if (ringsIntersect(rings[a], rings[b], a === b)) return "Polygon rings cannot cross or touch.";
		}
	}
	for (let i = 1; i < rings.length; i++) {
		if (!pointInRing(rings[i][0], rings[0])) return "Polygon holes must be inside the outer ring.";
		for (let j = 1; j < rings.length; j++) {
			if (i !== j && pointInRing(rings[i][0], rings[j])) return "Polygon holes cannot be nested.";
		}
	}
};

const record = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === "object" && !Array.isArray(value)
	? value as Record<string, unknown> : undefined;

const jsonValue = (value: unknown): unknown => {
	if (typeof value !== "string") return value;
	try { return JSON.parse(value); } catch { return undefined; }
};

const readRing = (value: unknown): GeometryVertex[] | undefined => {
	if (!validVertices(value) || value.length < 4 || !sameVertex(value[0], value[value.length - 1])) return;
	return copyVertices(value.slice(0, -1));
};

export const parseObjectGeometry = (value: unknown): EditableGeometry | undefined => {
	const input = record(jsonValue(value));
	if (!input || "crs" in input) return;
	const shape = input.type === "Feature" ? record(input.geometry) : input;
	if (!shape || "crs" in shape) return;
	const { type, coordinates } = shape;
	let geometry: EditableGeometry;
	if (type === "Point" && isGeometryVertex(coordinates)) {
		geometry = { kind: "point", vertices: copyVertices([coordinates]) };
	} else if (type === "LineString" && validVertices(coordinates)) {
		geometry = { kind: "line", vertices: copyVertices(coordinates) };
	} else if (type === "Polygon" && Array.isArray(coordinates) && coordinates.length) {
		const rings: GeometryVertex[][] = [];
		for (const ring of coordinates) {
			const parsed = readRing(ring);
			if (!parsed) return;
			rings.push(parsed);
		}
		const [vertices, ...holes] = rings;
		geometry = holes.length ? { kind: "polygon", vertices, holes } : { kind: "polygon", vertices };
	} else return;
	return validateObjectGeometry(geometry) ? undefined : geometry;
};

const closeRing = (vertices: GeometryVertex[]) => copyVertices([...vertices, vertices[0]]);

export const serializeObjectGeometry = (geometry: EditableGeometry): GeoJSONGeometry | undefined => {
	if (validateObjectGeometry(geometry)) return;
	const { kind, vertices, holes } = geometry;
	if (kind === "point") return { type: "Point", coordinates: [...vertices[0]] };
	if (kind === "line") return { type: "LineString", coordinates: copyVertices(vertices) };
	return { type: "Polygon", coordinates: [closeRing(vertices), ...(holes ?? []).map(closeRing)] };
};

const mapVertices = (geometry: EditableGeometry, map: (vertex: GeometryVertex, index: number, ringIndex: number) => GeometryVertex): EditableGeometry => ({
	kind: geometry.kind,
	vertices: geometry.vertices.map((vertex, index) => map(vertex, index, 0)),
	...(geometry.holes && { holes: geometry.holes.map((ring, i) => ring.map((vertex, index) => map(vertex, index, i + 1))) }),
});

export const moveGeometryVertex = (geometry: EditableGeometry, index: number, point: GeometryVertex, ringIndex = 0): EditableGeometry | undefined => {
	if (!Number.isInteger(index) || index < 0 || !Number.isInteger(ringIndex) || ringIndex < 0 || !isGeometryVertex(point) || validateObjectGeometry(geometry)) return;
	const ring = ringIndex === 0 ? geometry.vertices : geometry.holes?.[ringIndex - 1];
	if (!ring || index >= ring.length) return;
	const moved = mapVertices(geometry, (vertex, i, r) => [...(i === index && r === ringIndex ? point : vertex)]);
	return validateObjectGeometry(moved) ? undefined : moved;
};

export const moveObjectGeometry = (geometry: EditableGeometry, delta: GeometryVertex): EditableGeometry | undefined => {
	if (!Array.isArray(delta) || delta.length !== 2 || !Number.isFinite(delta[0]) || !Number.isFinite(delta[1]) || validateObjectGeometry(geometry)) return;
	const moved = mapVertices(geometry, ([lon, lat]) => [lon + delta[0], lat + delta[1]]);
	return validateObjectGeometry(moved) ? undefined : moved;
};

const numericCoordinate = (value: unknown) => typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : Number.NaN;
const namedPoint = (value: Record<string, unknown>) => parseObjectGeometry({
	type: "Point",
	coordinates: [numericCoordinate(value.lon ?? value.lng ?? value.long ?? value.longitude), numericCoordinate(value.lat ?? value.latitude)],
});

const geohashAlphabet = "0123456789bcdefghjkmnpqrstuvwxyz";
const pointFromGeohash = (value: string): EditableGeometry | undefined => {
	if (!/^[0-9bcdefghjkmnpqrstuvwxyz]{4,12}$/i.test(value)) return;
	const lon = [-180, 180];
	const lat = [-90, 90];
	let longitudeBit = true;
	for (const character of value.toLowerCase()) {
		const digit = geohashAlphabet.indexOf(character);
		for (let bit = 16; bit > 0; bit >>= 1) {
			const range = longitudeBit ? lon : lat;
			range[digit & bit ? 0 : 1] = (range[0] + range[1]) / 2;
			longitudeBit = !longitudeBit;
		}
	}
	return { kind: "point", vertices: [[(lon[0] + lon[1]) / 2, (lat[0] + lat[1]) / 2]] };
};

const pointFromString = (value: string): EditableGeometry | undefined => {
	const text = value.trim();
	const pair = text.match(/^(-?[\d.]+)\s*,\s*(-?[\d.]+)$/);
	if (pair) return parseObjectGeometry({ type: "Point", coordinates: [Number(pair[2]), Number(pair[1])] });
	const wkt = text.match(/^POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$/i);
	if (wkt) return parseObjectGeometry({ type: "Point", coordinates: [Number(wkt[1]), Number(wkt[2])] });
	return pointFromGeohash(text);
};

const geometryProperty = (value: unknown, type: string): EditableGeometry | undefined => {
	const parsed = parseObjectGeometry(value);
	if (parsed) return type === "geoshape" || parsed.kind === "point" ? parsed : undefined;
	const input = record(jsonValue(value));
	if (type === "geoshape") return input?.type === "geoShape" ? parseObjectGeometry(input.geoShape) : undefined;
	if (input?.type === "geoPoint") {
		const point = record(input.geoPoint);
		return point ? namedPoint(point) : undefined;
	}
	if (input && !("type" in input)) return namedPoint(input);
	return typeof value === "string" ? pointFromString(value) : undefined;
};

const isGeoType = (type: string) => type === "geoshape" || type === "geopoint" || type === "geohash";

export const objectGeometryOverlays = (objects: readonly Obj[], types: readonly ObjectType[] = []): ObjectGeometryOverlay[] => {
	const typesByName = new Map(types.map(type => [type.apiName, type]));
	const overlays = new Map<string, ObjectGeometryOverlay>();
	for (const object of objects) {
		const add = (geometry: EditableGeometry, property?: string) => {
			const id = JSON.stringify([object.__apiName, String(object.__primaryKey), property]);
			if (!overlays.has(id)) overlays.set(id, { id, object, geometry, ...(property !== undefined && { property }) });
		};
		const definitions = Object.entries(typesByName.get(object.__apiName)?.properties ?? {});
		let found = false;
		for (const [property, definition] of definitions) {
			const type = definition.dataType.type.toLowerCase();
			if (!isGeoType(type)) continue;
			const geometry = geometryProperty(object[property], type);
			if (!geometry) continue;
			found = true;
			add(geometry, property);
		}
		if (found) continue;
		const geometryType = definitions.find(([property]) => property === "geometry")?.[1];
		const allowFallbackGeometry = !geometryType || !isGeoType(geometryType.dataType.type.toLowerCase());
		const geometry = allowFallbackGeometry ? parseObjectGeometry(object.geometry) ?? (typeof object.geometry === "string" ? pointFromString(object.geometry) : undefined) : undefined;
		if (geometry) add(geometry, "geometry");
		else {
			const point = namedPoint(object);
			if (point) add(point);
		}
	}
	return [...overlays.values()];
};
