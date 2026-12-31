import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { decodeGeohash } from "../lib/geo";
import { byRid } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { json, type Service } from "../router";

type Node = { id: string; lon: number; lat: number };
type Edge = { to: string; km: number; minutes: number };

const rad = Math.PI / 180;
const earthKm = 6371.0088;
const speeds: Record<string, number> = { driving: 60, walking: 5, cycling: 18, vessel: 35, aircraft: 750 };

const distanceKm = (a: Node, b: Node) => {
	const dLat = (b.lat - a.lat) * rad;
	const dLon = (b.lon - a.lon) * rad;
	const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
	return 2 * earthKm * Math.asin(Math.min(1, Math.sqrt(h)));
};

const rowsOf = async (datasetRid: string, branch?: string) => {
	if (byRid(datasetRid)?.type !== "dataset") return undefined;
	const result = await execute(scan(datasetRid, undefined, branch), { maxRows: 0 });
	return result.rows.map((cells) =>
		Object.fromEntries(result.columns.map((c, i) => [c.name, cells[i] === null || cells[i] === undefined ? "" : String(cells[i])])),
	);
};

const pointOf = (row: Record<string, string>, keys: string[]) => {
	const find = (names: string[]) => keys.find((k) => names.includes(k.toLowerCase()));
	const rawLat = row[find(["lat", "latitude"]) ?? ""];
	const rawLon = row[find(["lon", "lng", "long", "longitude"]) ?? ""];
	const [lat, lon] = [Number(rawLat), Number(rawLon)];
	if (rawLat?.trim() && rawLon?.trim() && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return [lon, lat];
	const hash = row[find(["location", "geohash"]) ?? ""];
	return hash ? decodeGeohash(hash) : undefined;
};

const graphOf = async (nodesRid: string, edgesRid: string, speedKph: number, branch?: string) => {
	const [nodeRows, edgeRows] = await Promise.all([rowsOf(nodesRid, branch), rowsOf(edgesRid, branch)]);
	if (!nodeRows || !edgeRows) return undefined;
	const nodes = new Map<string, Node>();
	const adj = new Map<string, Edge[]>();
	const nKeys = Object.keys(nodeRows[0] ?? {});
	const idKey = nKeys.find((k) => ["id", "code", "node_id", "node"].includes(k.toLowerCase())) ?? nKeys[0] ?? "id";
	for (const row of nodeRows) {
		const id = row[idKey];
		const pt = id ? pointOf(row, nKeys) : undefined;
		if (id && pt) {
			nodes.set(id, { id, lon: pt[0], lat: pt[1] });
			adj.set(id, []);
		}
	}
	const eKeys = Object.keys(edgeRows[0] ?? {});
	const find = (names: string[]) => eKeys.find((k) => names.includes(k.toLowerCase()));
	const fromKey = find(["origin", "from", "source", "from_id"]) ?? eKeys[0] ?? "origin";
	const toKey = find(["dest", "destination", "to", "target", "to_id"]) ?? eKeys[1] ?? "dest";
	const kmKey = find(["distance_km", "km", "distance"]);
	const minKey = find(["duration_min", "minutes", "duration", "cost"]);
	const oneWayKey = find(["one_way", "oneway", "directed"]);
	const push = (a: string, b: string, km: number, minutes: number) => {
		const list = adj.get(a);
		if (list && !list.some((e) => e.to === b && e.minutes <= minutes)) list.push({ to: b, km, minutes });
	};
	for (const row of edgeRows) {
		const [a, b] = [nodes.get(row[fromKey]), nodes.get(row[toKey])];
		if (!a || !b || a.id === b.id) continue;
		const distance = Number(row[kmKey ?? ""]);
		const duration = Number(row[minKey ?? ""]);
		const km = Number.isFinite(distance) && distance > 0 ? distance : distanceKm(a, b);
		const minutes = Number.isFinite(duration) && duration > 0 ? duration : (km / speedKph) * 60;
		push(a.id, b.id, km, minutes);
		if (!/^(true|1)$/i.test(row[oneWayKey ?? ""] ?? "")) push(b.id, a.id, km, minutes);
	}
	return { nodes, adj };
};

const dijkstra = (nodes: Map<string, Node>, adj: Map<string, Edge[]>, start: string) => {
	const dist = new Map<string, { km: number; minutes: number; prev?: string }>([[start, { km: 0, minutes: 0 }]]);
	const visited = new Set<string>();
	while (visited.size < nodes.size) {
		let best: string | undefined;
		for (const [id, d] of dist) if (!visited.has(id) && (!best || d.minutes < dist.get(best)!.minutes)) best = id;
		if (!best) break;
		visited.add(best);
		const cur = dist.get(best)!;
		for (const edge of adj.get(best) ?? []) {
			const minutes = cur.minutes + edge.minutes;
			if (minutes < (dist.get(edge.to)?.minutes ?? Infinity)) dist.set(edge.to, { km: cur.km + edge.km, minutes, prev: best });
		}
	}
	return dist;
};

type Position = [number, number];

const extentOf = (input: Position[]) => {
	const sorted = [...input].sort(([ax, ay], [bx, by]) => ax - bx || ay - by);
	const points = sorted.filter(([x, y], i) => i === 0 || x !== sorted[i - 1][0] || y !== sorted[i - 1][1]);
	if (points.length === 1) return { type: "Point", coordinates: points[0] };
	const half = (ordered: Position[]) => {
		const hull: Position[] = [];
		for (const p of ordered) {
			while (hull.length >= 2) {
				const [a, b] = hull.slice(-2);
				if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0])) break;
				hull.pop();
			}
			hull.push(p);
		}
		return hull;
	};
	const hull = [...half(points).slice(0, -1), ...half(points.toReversed()).slice(0, -1)];
	return hull.length === 2
		? { type: "LineString", coordinates: hull }
		: { type: "Polygon", coordinates: [[...hull, hull[0]]] };
};

const svc: Service = {
	name: "map-routing",
	prefix: "/fossantir/api/routing",
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const route = path.slice("/fossantir/api/routing".length);
		if (route !== "/route" && route !== "/isochrones") return undefined;
		const input = ((await body()) ?? {}) as Record<string, unknown>;
		const nodesRid = String(input.nodesDatasetRid ?? "ri.foundry.main.dataset.airports");
		const edgesRid = String(input.edgesDatasetRid ?? "ri.foundry.main.dataset.flights");
		const profile = String(input.profile ?? "driving").toLowerCase();
		const speed = Number(input.speedKph ?? speeds[profile]);
		if (!Number.isFinite(speed) || speed <= 0) return invalidArgument(undefined, { profile });
		const graph = await graphOf(nodesRid, edgesRid, speed, typeof input.branch === "string" ? input.branch : undefined);
		if (!graph) return resourceNotFound(undefined, { nodesDatasetRid: nodesRid, edgesDatasetRid: edgesRid });
		const origin = graph.nodes.get(String(input.origin ?? ""));
		if (!origin) return invalidArgument(undefined, { origin: input.origin });
		const dist = dijkstra(graph.nodes, graph.adj, origin.id);
		if (route === "/route") {
			const dest = String(input.destination ?? "");
			if (!graph.nodes.has(dest)) return invalidArgument(undefined, { destination: input.destination });
			const hit = dist.get(dest);
			if (!hit) return json({ reachable: false, nodes: [], legs: [], distanceKm: 0, durationMinutes: 0, geometry: null });
			const ids: string[] = [];
			for (let at: string | undefined = dest; at; at = dist.get(at)?.prev) ids.unshift(at);
			const legs = ids.slice(1).map((to, i) => {
				const from = ids[i];
				const prev = dist.get(from)!;
				const cur = dist.get(to)!;
				return { from, to, distanceKm: Number((cur.km - prev.km).toFixed(3)), durationMinutes: Number((cur.minutes - prev.minutes).toFixed(3)) };
			});
			const coordinates = ids.map((id) => [graph.nodes.get(id)!.lon, graph.nodes.get(id)!.lat]);
			return json({
				reachable: true,
				nodes: ids,
				legs,
				distanceKm: Number(hit.km.toFixed(3)),
				durationMinutes: Number(hit.minutes.toFixed(3)),
				geometry: coordinates.length > 1 ? { type: "LineString", coordinates } : { type: "Point", coordinates: coordinates[0] },
			});
		}
		const contours = Array.isArray(input.contoursMinutes) ? input.contoursMinutes.map(Number) : [];
		if (!contours.length || contours.length > 12 || contours.some((m) => !Number.isFinite(m) || m <= 0))
			return invalidArgument(undefined, { contoursMinutes: input.contoursMinutes });
		const features = [...new Set(contours)].sort((a, b) => a - b).map((minutes) => {
			const reachable = [...dist.entries()].filter(([, d]) => d.minutes <= minutes);
			const points = reachable.flatMap(([id, d]): Position[] => {
				const { lon, lat } = graph.nodes.get(id)!;
				const remaining = minutes - d.minutes;
				return [[lon, lat], ...(graph.adj.get(id) ?? []).flatMap((edge): Position[] => {
					if (remaining <= 0 || remaining >= edge.minutes) return [];
					const next = graph.nodes.get(edge.to)!;
					const fraction = remaining / edge.minutes;
					return [[lon + (next.lon - lon) * fraction, lat + (next.lat - lat) * fraction]];
				})];
			});
			return {
				type: "Feature",
				properties: { minutes, reachableNodes: reachable.map(([id]) => id).sort() },
				geometry: extentOf(points),
			};
		});
		return json({ type: "FeatureCollection", features });
	},
};

export default svc;
