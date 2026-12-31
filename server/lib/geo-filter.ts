import { derivedFields, derivedValues } from "./geo";
import { type Geometry, pointField, rowGeometry } from "./geo-tiles";
import type { Field } from "./store";

type Pair = [number, number];
type Ring = Pair[];
type Box = { minLon: number; maxLon: number; minLat: number; maxLat: number };
type TypeLike = { id: string; fields: Field[]; primaryKey?: string; titleProperty?: string };
type Node = Record<string, unknown>;

const units: Record<string, number> = {
	MILLIMETERS: 0.001,
	CENTIMETERS: 0.01,
	METERS: 1,
	KILOMETERS: 1_000,
	INCHES: 0.0254,
	FEET: 0.3048,
	YARDS: 0.9144,
	MILES: 1609.344,
	NAUTICAL_MILES: 1852,
};

export const geoQueryTypes = new Set([
	"withinDistanceOf",
	"withinBoundingBox",
	"intersectsBoundingBox",
	"doesNotIntersectBoundingBox",
	"withinPolygon",
	"intersectsPolygon",
	"doesNotIntersectPolygon",
]);

export const hasGeoWhere = (node: unknown): boolean => {
	if (!node || typeof node !== "object") return false;
	const { type, value } = node as Node;
	if (typeof type === "string" && geoQueryTypes.has(type)) return true;
	if ((type === "and" || type === "or") && Array.isArray(value)) return value.some(hasGeoWhere);
	if (type === "not") return hasGeoWhere(value);
	return false;
};

const pairOf = (raw: unknown): Pair | undefined => {
	const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Node).coordinates : raw;
	if (!Array.isArray(value) || value.length < 2) return undefined;
	const [lon, lat] = [Number(value[0]), Number(value[1])];
	return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : undefined;
};

const ringOf = (raw: unknown): Ring | undefined => {
	if (!Array.isArray(raw) || raw.length < 4) return undefined;
	const pts = raw.map(pairOf);
	if (pts.some((p) => !p)) return undefined;
	const ring = pts as Ring;
	const [first, last] = [ring[0], ring.at(-1)!];
	return first[0] === last[0] && first[1] === last[1] ? ring : undefined;
};

const polygonOf = (raw: unknown): Ring[] | undefined => {
	const coords = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Node).coordinates : raw;
	if (!Array.isArray(coords) || !coords.length) return undefined;
	const rings = coords.map(ringOf);
	return rings.every(Boolean) ? (rings as Ring[]) : undefined;
};

const boxOf = (raw: unknown): Box | undefined => {
	if (!raw || typeof raw !== "object") return undefined;
	const top = pairOf((raw as Node).topLeft);
	const bottom = pairOf((raw as Node).bottomRight);
	if (!top || !bottom || top[1] < bottom[1]) return undefined;
	return { minLon: top[0], maxLon: bottom[0], minLat: bottom[1], maxLat: top[1] };
};

const metersOf = (raw: unknown): number | undefined => {
	if (!raw || typeof raw !== "object") return undefined;
	const distance = Number((raw as Node).value);
	const scale = units[String((raw as Node).unit ?? "").toUpperCase()];
	return Number.isFinite(distance) && distance >= 0 && scale ? distance * scale : undefined;
};

const distanceMeters = ([lon1, lat1]: Pair, [lon2, lat2]: Pair) => {
	const rad = Math.PI / 180;
	const dLat = (lat2 - lat1) * rad;
	const dLon = (lon2 - lon1) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
	return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
};

const onSegment = ([px, py]: Pair, [ax, ay]: Pair, [bx, by]: Pair) =>
	Math.abs((bx - ax) * (py - ay) - (by - ay) * (px - ax)) <= 1e-9 &&
	px >= Math.min(ax, bx) - 1e-9 &&
	px <= Math.max(ax, bx) + 1e-9 &&
	py >= Math.min(ay, by) - 1e-9 &&
	py <= Math.max(ay, by) + 1e-9;

const inRing = (point: Pair, ring: Ring) => {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		if (onSegment(point, ring[j], ring[i])) return true;
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
};

const inPolygon = (point: Pair, rings: Ring[]) =>
	inRing(point, rings[0]) && !rings.slice(1).some((hole) => inRing(point, hole));

const inBox = ([lon, lat]: Pair, box: Box) =>
	lat >= box.minLat && lat <= box.maxLat && (box.minLon <= box.maxLon ? lon >= box.minLon && lon <= box.maxLon : lon >= box.minLon || lon <= box.maxLon);

const orient = ([ax, ay]: Pair, [bx, by]: Pair, [cx, cy]: Pair) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const segmentsCross = (a: Pair, b: Pair, c: Pair, d: Pair) => {
	const [o1, o2, o3, o4] = [orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)];
	if ((o1 > 0 && o2 < 0 || o1 < 0 && o2 > 0) && (o3 > 0 && o4 < 0 || o3 < 0 && o4 > 0)) return true;
	return onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d);
};

const pointsOf = (g: Geometry): Pair[] => {
	if (g.type === "Point") return [g.coordinates as Pair];
	if (g.type === "MultiPoint" || g.type === "LineString") return g.coordinates as Pair[];
	if (g.type === "MultiLineString" || g.type === "Polygon") return (g.coordinates as Pair[][]).flat();
	return (g.coordinates as Pair[][][]).flat(2);
};

const edgesOf = (g: Geometry): [Pair, Pair][] => {
	const lines =
		g.type === "LineString"
			? [g.coordinates as Pair[]]
			: g.type === "MultiLineString" || g.type === "Polygon"
				? (g.coordinates as Pair[][])
				: g.type === "MultiPolygon"
					? (g.coordinates as Pair[][][]).flat()
					: [];
	return lines.flatMap((line) => line.slice(1).map((pt, i) => [line[i], pt] as [Pair, Pair]));
};

const shapeContains = (g: Geometry, pt: Pair): boolean => {
	if (g.type === "Polygon") return inPolygon(pt, g.coordinates as Ring[]);
	if (g.type === "MultiPolygon") return (g.coordinates as Ring[][]).some((rings) => inPolygon(pt, rings));
	return false;
};

const intersectsPolygon = (g: Geometry, rings: Ring[]) => {
	if (pointsOf(g).some((pt) => inPolygon(pt, rings))) return true;
	if (rings[0].some((pt) => shapeContains(g, pt))) return true;
	const polyEdges = rings.flatMap((ring) => ring.slice(1).map((pt, i) => [ring[i], pt] as [Pair, Pair]));
	return edgesOf(g).some(([a, b]) => polyEdges.some(([c, d]) => segmentsCross(a, b, c, d)));
};

const boxRing = (b: Box): Ring => [
	[b.minLon, b.minLat],
	[b.maxLon, b.minLat],
	[b.maxLon, b.maxLat],
	[b.minLon, b.maxLat],
	[b.minLon, b.minLat],
];

const targetName = (t: TypeLike, node: Node, invalid: (name: string, params?: Node) => Error) => {
	const hasField = node.field !== undefined && node.field !== null;
	const hasId = node.propertyIdentifier !== undefined && node.propertyIdentifier !== null;
	if (hasField === hasId) throw invalid("InvalidArgument");
	const id = node.propertyIdentifier as Node | undefined;
	const raw = hasField
		? String(node.field)
		: id?.type === "property"
			? String(id.apiName ?? "")
			: id?.type === "primaryKeyProperty"
				? (t.primaryKey ?? "")
				: id?.type === "titleProperty"
					? (t.titleProperty ?? "")
					: "";
	const name = raw.replace(/^properties\./, "");
	const fields = [...t.fields, ...derivedFields(t.id)];
	const hasPair = fields.some((f) => /^lat(itude)?$/i.test(f.name)) && fields.some((f) => /^lon(g|gitude)?$/i.test(f.name));
	if (fields.some((f) => f.name === name) || (name === pointField && hasPair)) return name;
	throw invalid("PropertiesNotFound", { properties: [raw || String(node.field ?? "")] });
};

export const compileGeoCheck = (
	t: TypeLike,
	node: Node,
	invalid: (name: string, params?: Node) => Error,
): ((row: Record<string, string>) => boolean) => {
	const field = targetName(t, node, invalid);
	const { type, value } = node;
	const geomOf = (row: Record<string, string>) => rowGeometry(row, field, derivedValues(t.id, row));
	if (type === "withinDistanceOf") {
		const center = pairOf((value as Node | undefined)?.center);
		const meters = metersOf((value as Node | undefined)?.distance);
		if (!center || meters === undefined) throw invalid("InvalidArgument");
		return (row) => {
			const g = geomOf(row);
			return Boolean(g && pointsOf(g).some((pt) => distanceMeters(pt, center) <= meters));
		};
	}
	if (type === "withinBoundingBox" || type === "intersectsBoundingBox" || type === "doesNotIntersectBoundingBox") {
		const box = boxOf(value);
		if (!box) throw invalid("InvalidArgument");
		const check = (g: Geometry) =>
			type === "withinBoundingBox"
				? pointsOf(g).every((pt) => inBox(pt, box))
				: pointsOf(g).some((pt) => inBox(pt, box)) || (box.minLon <= box.maxLon && intersectsPolygon(g, [boxRing(box)]));
		return (row) => {
			const g = geomOf(row);
			return Boolean(g && (type === "doesNotIntersectBoundingBox" ? !check(g) : check(g)));
		};
	}
	const rings = polygonOf(value);
	if (!rings) throw invalid("InvalidArgument");
	const check = (g: Geometry) => (type === "withinPolygon" ? pointsOf(g).every((pt) => inPolygon(pt, rings)) : intersectsPolygon(g, rings));
	return (row) => {
		const g = geomOf(row);
		return Boolean(g && (type === "doesNotIntersectPolygon" ? !check(g) : check(g)));
	};
};
