import { type Field, filesOf, resources } from "./store";
import { vulcanValues } from "./vulcan";

type Row = Record<string, string>;
type Route = {
	objectType: string;
	property: string;
	from: string;
	to: string;
	target: string;
	key: string;
	point: string;
};

export const geohashProperties = new Set([
	"airports.location",
	"tracked_assets.location",
]);

export const routes: Route[] = [
	{
		objectType: "flights",
		property: "route",
		from: "origin",
		to: "dest",
		target: "airports",
		key: "code",
		point: "location",
	},
];

const base32 = "0123456789bcdefghjkmnpqrstuvwxyz";

export const geohashBounds = (hash: string) => {
	const lat = [-90, 90];
	const lon = [-180, 180];
	let even = true;
	for (const char of hash.toLowerCase()) {
		const bits = base32.indexOf(char);
		if (bits < 0) return undefined;
		for (let shift = 4; shift >= 0; shift--) {
			const range = even ? lon : lat;
			const mid = (range[0] + range[1]) / 2;
			if ((bits >> shift) & 1) range[0] = mid;
			else range[1] = mid;
			even = !even;
		}
	}
	return { west: lon[0], east: lon[1], south: lat[0], north: lat[1] };
};

export const decodeGeohash = (hash: string) => {
	const bounds = geohashBounds(hash);
	return bounds && [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2];
};

export const encodeGeohash = (longitude: number, latitude: number, precision: number) => {
	const lat = [-90, 90];
	const lon = [-180, 180];
	let hash = "";
	let even = true;
	while (hash.length < precision) {
		let bits = 0;
		for (let step = 0; step < 5; step++) {
			const [range, value] = even ? [lon, longitude] : [lat, latitude];
			const mid = (range[0] + range[1]) / 2;
			const upper = value >= mid;
			range[upper ? 0 : 1] = mid;
			bits = bits * 2 + Number(upper);
			even = !even;
		}
		hash += base32[bits];
	}
	return hash;
};

const rowsOfDataset = (name: string): Row[] => {
	const rid = resources.find(
		(r) => r.type === "dataset" && r.name === name,
	)?.rid;
	if (!rid) return [];
	return filesOf(rid)
		.filter((f) => f.path.endsWith(".csv"))
		.flatMap((f) => {
			const [head, ...lines] = f.content.split(/\r?\n/).filter(Boolean);
			const cols = head?.split(",") ?? [];
			return lines.map((line) => {
				const cells = line.split(",");
				return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
			});
		});
};

export const derivedFields = (objectType: string): Field[] => [
	...routes
		.filter((route) => route.objectType === objectType)
		.map((route) => ({
			name: route.property,
			type: "GEOSHAPE",
			nullable: true,
		})),
	...(objectType === "tracked_assets"
		? [{ name: "location", type: "GEOHASH", nullable: false }]
		: objectType === "areas_of_interest"
			? [{ name: "boundary", type: "GEOSHAPE", nullable: false }]
			: []),
];

export const derivedValues = (objectType: string, row: Row) => {
	const values: Record<string, unknown> = vulcanValues(objectType, row);
	if (objectType === "tracked_assets") {
		values.location = {
			type: "geoPoint",
			geoPoint: { latitude: Number(row.lat), longitude: Number(row.lon) },
		};
	}
	if (objectType === "areas_of_interest") {
		const latitude = (Number(row.lat) * Math.PI) / 180;
		const longitude = (Number(row.lon) * Math.PI) / 180;
		const distance = Number(row.radius_km) / 6371.0088;
		const ring = Array.from({ length: 64 }, (_, index) => {
			const bearing = (index * 2 * Math.PI) / 64;
			const lat = Math.asin(
				Math.sin(latitude) * Math.cos(distance) +
					Math.cos(latitude) * Math.sin(distance) * Math.cos(bearing),
			);
			const lon =
				longitude +
				Math.atan2(
					Math.sin(bearing) * Math.sin(distance) * Math.cos(latitude),
					Math.cos(distance) - Math.sin(latitude) * Math.sin(lat),
				);
			return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
		}).reverse();
		ring.push([...ring[0]]);
		values.boundary = {
			type: "geoShape",
			geoShape: { type: "Polygon", coordinates: [ring] },
		};
	}
	for (const route of routes) {
		if (route.objectType !== objectType) continue;
		const targets = rowsOfDataset(route.target);
		const coordinates = [row[route.from], row[route.to]].map((key) => {
			const hash = targets.find((t) => t[route.key] === key)?.[route.point];
			return hash ? decodeGeohash(hash) : undefined;
		});
		values[route.property] = coordinates.every(Boolean)
			? {
					type: "geoShape",
					geoShape: { type: "LineString", coordinates },
				}
			: { type: "null", null: {} };
	}
	return values;
};
