import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { decodeGeohash, derivedFields, derivedValues, geohashProperties } from "./geo";
import { objectTypeDefs, resources, schemaOf } from "./store";

type Position = number[];
export type Geometry =
	| { type: "Point"; coordinates: Position }
	| { type: "MultiPoint"; coordinates: Position[] }
	| { type: "LineString"; coordinates: Position[] }
	| { type: "MultiLineString"; coordinates: Position[][] }
	| { type: "Polygon"; coordinates: Position[][] }
	| { type: "MultiPolygon"; coordinates: Position[][][] };
type Scalar = string | number | boolean;
export type Feature = {
	id: number;
	geometry: Geometry;
	properties: Record<string, Scalar>;
};
export type GeoSource = {
	name: string;
	datasetRid: string;
	geometryFields: string[];
};

const latNames = ["lat", "latitude"];
const lonNames = ["lon", "lng", "long", "longitude"];
const shapeNames = ["geometry", "geom", "geojson", "shape", "wkt"];
export const pointField = "location";

const isNumber = (value: string) =>
	value.trim() !== "" && !Number.isNaN(Number(value));

export const resolveSource = (ref: string): GeoSource | undefined => {
	const name = ref.startsWith("ri.ontology.main.object-type.")
		? ref.slice("ri.ontology.main.object-type.".length)
		: undefined;
	const def = objectTypeDefs.find(
		(d) => d.id === name || d.rid === ref || d.datasetRid === ref,
	);
	const resource = resources.find(
		(r) =>
			r.type === "dataset" &&
			(r.rid === (def?.datasetRid ?? ref) || (!def && r.name === name)),
	);
	if (!resource) return undefined;
	const objectName = def?.id ?? resource.name;
	const columns = (schemaOf(resource.rid)?.fields ?? []).map((f) => f.name);
	const lower = columns.map((c) => c.toLowerCase());
	const hasPair =
		lower.some((c) => latNames.includes(c)) &&
		lower.some((c) => lonNames.includes(c));
	const geometryFields = [
		...derivedFields(objectName)
			.filter((f) => f.type === "GEOSHAPE" || f.type === "GEOHASH")
			.map((f) => f.name),
		...columns.filter(
			(c) =>
				geohashProperties.has(`${objectName}.${c}`) ||
				shapeNames.includes(c.toLowerCase()),
		),
		...(hasPair ? [pointField] : []),
	];
	return {
		name: objectName,
		datasetRid: resource.rid,
		geometryFields: [...new Set(geometryFields)],
	};
};

const parseShape = (value: string): Geometry | undefined => {
	const text = value.trim();
	if (text.startsWith("{")) {
		try {
			const parsed = JSON.parse(text);
			const geometry = parsed?.type === "Feature" ? parsed.geometry : parsed;
			return Array.isArray(geometry?.coordinates) ? geometry : undefined;
		} catch {
			return undefined;
		}
	}
	const point = text.match(/^POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)$/i);
	if (point)
		return { type: "Point", coordinates: [Number(point[1]), Number(point[2])] };
	const pair = text.match(/^(-?[\d.]+)\s*,\s*(-?[\d.]+)$/);
	if (pair)
		return { type: "Point", coordinates: [Number(pair[2]), Number(pair[1])] };
	const hash = decodeGeohash(text);
	return hash && /^[0-9b-hjkmnp-z]{4,12}$/i.test(text)
		? { type: "Point", coordinates: hash }
		: undefined;
};

const fromWireValue = (value: unknown): Geometry | undefined => {
	const wire = value as {
		type?: string;
		geoPoint?: { latitude: number; longitude: number };
		geoShape?: Geometry;
	};
	if (wire?.type === "geoPoint" && wire.geoPoint)
		return {
			type: "Point",
			coordinates: [wire.geoPoint.longitude, wire.geoPoint.latitude],
		};
	if (wire?.type === "geoShape" && wire.geoShape) return wire.geoShape;
	return undefined;
};

export const rowGeometry = (
	row: Record<string, string>,
	field: string,
	derived: Record<string, unknown>,
): Geometry | undefined => {
	const fromDerived = fromWireValue(derived[field]);
	if (fromDerived) return fromDerived;
	if (field === pointField || latNames.includes(field.toLowerCase()) || lonNames.includes(field.toLowerCase())) {
		const key = (names: string[]) =>
			Object.keys(row).find((k) => names.includes(k.toLowerCase()));
		const lat = row[key(latNames) ?? ""];
		const lon = row[key(lonNames) ?? ""];
		if (lat !== undefined && lon !== undefined && isNumber(lat) && isNumber(lon))
			return { type: "Point", coordinates: [Number(lon), Number(lat)] };
		if (field !== pointField) return undefined;
	}
	const raw = row[field];
	return raw ? parseShape(raw) : undefined;
};

const rowsOf = async (datasetRid: string) => {
	const result = await execute(scan(datasetRid));
	return result.rows.map((cells) =>
		Object.fromEntries(
			result.columns.map((c, i) => [
				c.name,
				cells[i] === null || cells[i] === undefined ? "" : String(cells[i]),
			]),
		),
	);
};

export const featuresOf = async (
	source: GeoSource,
	field = source.geometryFields[0],
	key: (column: string) => string = (column) => column,
): Promise<Feature[]> => {
	if (!field) return [];
	const rows = await rowsOf(source.datasetRid);
	return rows.flatMap((row, index) => {
		const derived = derivedValues(source.name, row);
		const geometry = rowGeometry(row, field, derived);
		if (!geometry) return [];
		const properties: Record<string, Scalar> = {};
		for (const [column, value] of Object.entries(row)) {
			if (value === "") continue;
			properties[key(column)] = isNumber(value) ? Number(value) : value;
		}
		return [{ id: index + 1, geometry, properties }];
	});
};

const project = (lon: number, lat: number, z: number) => {
	const scale = 2 ** z;
	const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
	const sin = Math.sin((clamped * Math.PI) / 180);
	return [
		((lon + 180) / 360) * scale,
		(0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
	];
};

class Writer {
	bytes: number[] = [];
	varint(input: number) {
		let value = input;
		while (value > 0x7f) {
			this.bytes.push((value & 0x7f) | 0x80);
			value = Math.floor(value / 128);
		}
		this.bytes.push(value);
	}
	tag(field: number, wire: number) {
		this.varint((field << 3) | wire);
	}
	string(field: number, text: string) {
		this.message(field, new TextEncoder().encode(text));
	}
	message(field: number, data: Uint8Array | number[]) {
		this.tag(field, 2);
		this.varint(data.length);
		for (const byte of data) this.bytes.push(byte);
	}
	packed(field: number, values: number[]) {
		const inner = new Writer();
		for (const value of values) inner.varint(value);
		this.message(field, inner.bytes);
	}
	double(field: number, value: number) {
		this.tag(field, 1);
		const view = new DataView(new ArrayBuffer(8));
		view.setFloat64(0, value, true);
		for (let i = 0; i < 8; i++) this.bytes.push(view.getUint8(i));
	}
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31);
const command = (id: number, count: number) => (id & 7) | (count << 3);

const ringArea = (ring: number[][]) => {
	let sum = 0;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
	return sum;
};

const encodeGeometry = (lines: number[][][], close: boolean) => {
	const out: number[] = [];
	let cx = 0;
	let cy = 0;
	for (const raw of lines) {
		const line = close ? raw.slice(0, -1) : raw;
		const points = line.filter(
			(p, i) => i === 0 || p[0] !== line[i - 1][0] || p[1] !== line[i - 1][1],
		);
		if (points.length < (close ? 3 : 2)) continue;
		points.forEach(([x, y], i) => {
			if (i === 0) out.push(command(1, 1));
			if (i === 1) out.push(command(2, points.length - 1));
			out.push(zigzag(x - cx), zigzag(y - cy));
			cx = x;
			cy = y;
		});
		if (close) out.push(command(7, 1));
	}
	return out;
};

export type TileLayer = { name: string; features: Feature[] };

export const encodeTile = (
	layers: TileLayer[],
	z: number,
	x: number,
	y: number,
	extent = 4096,
	buffer = 64,
) => {
	const tile = new Writer();
	const toTile = ([lon, lat]: Position) => {
		const [px, py] = project(lon, lat, z);
		return [Math.round((px - x) * extent), Math.round((py - y) * extent)];
	};
	const inside = (points: number[][]) => {
		const xs = points.map((p) => p[0]);
		const ys = points.map((p) => p[1]);
		return (
			Math.max(...xs) >= -buffer &&
			Math.min(...xs) <= extent + buffer &&
			Math.max(...ys) >= -buffer &&
			Math.min(...ys) <= extent + buffer
		);
	};
	let count = 0;
	for (const layer of layers) {
		const keys: string[] = [];
		const values: Scalar[] = [];
		const layerWriter = new Writer();
		layerWriter.tag(15, 0);
		layerWriter.varint(2);
		layerWriter.string(1, layer.name);
		for (const feature of layer.features) {
			const g = feature.geometry;
			const encoded = (() => {
				if (g.type === "Point" || g.type === "MultiPoint") {
					const points = (g.type === "Point" ? [g.coordinates] : g.coordinates)
						.map(toTile)
						.filter((p) => inside([p]));
					if (!points.length) return undefined;
					const out = [command(1, points.length)];
					let cx = 0;
					let cy = 0;
					for (const [px, py] of points) {
						out.push(zigzag(px - cx), zigzag(py - cy));
						cx = px;
						cy = py;
					}
					return { type: 1, geometry: out };
				}
				if (g.type === "LineString" || g.type === "MultiLineString") {
					const lines = (g.type === "LineString" ? [g.coordinates] : g.coordinates).map((l) => l.map(toTile));
					if (!lines.some(inside)) return undefined;
					return { type: 2, geometry: encodeGeometry(lines, false) };
				}
				const polygons = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
				const rings = polygons.flatMap((polygon) =>
					polygon.map((ring, index) => {
						const projected = ring.map(toTile);
						const exterior = ringArea(projected) > 0;
						return (index === 0) === exterior ? projected : projected.reverse();
					}),
				);
				if (!rings.some(inside)) return undefined;
				return { type: 3, geometry: encodeGeometry(rings, true) };
			})();
			if (!encoded?.geometry.length) continue;
			const tags: number[] = [];
			for (const [k, v] of Object.entries(feature.properties)) {
				let ki = keys.indexOf(k);
				if (ki < 0) ki = keys.push(k) - 1;
				let vi = values.indexOf(v);
				if (vi < 0) vi = values.push(v) - 1;
				tags.push(ki, vi);
			}
			const f = new Writer();
			f.tag(1, 0);
			f.varint(feature.id);
			f.packed(2, tags);
			f.tag(3, 0);
			f.varint(encoded.type);
			f.packed(4, encoded.geometry);
			layerWriter.message(2, f.bytes);
			count++;
		}
		for (const k of keys) layerWriter.string(3, k);
		for (const v of values) {
			const value = new Writer();
			if (typeof v === "string") value.string(1, v);
			else if (typeof v === "boolean") {
				value.tag(7, 0);
				value.varint(v ? 1 : 0);
			} else value.double(3, v);
			layerWriter.message(4, value.bytes);
		}
		layerWriter.tag(5, 0);
		layerWriter.varint(extent);
		tile.message(3, layerWriter.bytes);
	}
	return { bytes: new Uint8Array(tile.bytes), count };
};

export const boundsOf = (features: Feature[]) => {
	const positions: Position[] = [];
	const walk = (value: unknown) => {
		if (Array.isArray(value) && typeof value[0] === "number")
			positions.push(value as Position);
		else if (Array.isArray(value)) value.forEach(walk);
	};
	for (const f of features) walk(f.geometry.coordinates);
	if (!positions.length) return undefined;
	const lons = positions.map((p) => p[0]);
	const lats = positions.map((p) => p[1]);
	return [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)];
};

export const parseTilePath = (rest: string) => {
	const match = rest.match(/^(\d+)\/(\d+)\/(\d+)(?:\.(mvt|pbf))?$/);
	if (!match) return undefined;
	const [z, x, y] = match.slice(1, 4).map(Number);
	if (z > 24 || x >= 2 ** z || y >= 2 ** z) return undefined;
	return { z, x, y, format: match[4] ?? "mvt" };
};

export const geoSources = () =>
	[
		...new Set([
			...resources.filter((r) => r.type === "dataset").map((r) => r.rid),
		]),
	]
		.map(resolveSource)
		.filter((s): s is GeoSource => !!s && s.geometryFields.length > 0);

export const mvtResponse = (bytes: Uint8Array) =>
	new Response(bytes, {
		headers: {
			"content-type": "application/vnd.mapbox-vector-tile",
			"cache-control": "no-cache",
		},
	});
