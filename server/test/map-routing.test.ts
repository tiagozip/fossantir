import { expect, test } from "bun:test";
import { commitCsv, createDatasetAt, toCsv } from "../lib/dataset-write";
import route from "../services/map-routing";

const post = async (operation: string, payload: unknown) => {
	const path = `/fossantir/api/routing/${operation}`;
	const url = new URL(`http://localhost${path}`);
	const response = await route.handle({ path, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => payload });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};
const dataset = (columns: string[]) => {
	const rid = createDatasetAt(`/routing-${crypto.randomUUID()}`);
	const fields = columns.map((name) => ({ name, type: "STRING", nullable: false }));
	return { rid, write: (rows: unknown[][]) => commitCsv(rid, "master", "SNAPSHOT", toCsv(columns, rows), fields) };
};

test("routes use the fastest directed path and recompute when the network changes", async () => {
	const nodes = dataset(["id", "lon", "lat"]);
	const edges = dataset(["from", "to", "distance_km", "duration_min", "one_way"]);
	nodes.write([["A", 0, 0], ["B", 1, 0], ["C", 1, 1]]);
	edges.write([["A", "B", 100, 5, true], ["B", "C", 100, 5, true], ["A", "C", 150, 30, true]]);
	const input = { nodesDatasetRid: nodes.rid, edgesDatasetRid: edges.rid, origin: "A", destination: "C" };
	const first = await post("route", input);
	expect(first.status).toBe(200);
	expect(first.data).toEqual({
		reachable: true, nodes: ["A", "B", "C"], distanceKm: 200, durationMinutes: 10,
		legs: [{ from: "A", to: "B", distanceKm: 100, durationMinutes: 5 }, { from: "B", to: "C", distanceKm: 100, durationMinutes: 5 }],
		geometry: { type: "LineString", coordinates: [[0, 0], [1, 0], [1, 1]] },
	});
	expect((await post("route", { ...input, origin: "C", destination: "A" })).data).toMatchObject({ reachable: false, nodes: [], geometry: null });
	edges.write([["A", "C", 150, 7, false]]);
	expect((await post("route", input)).data).toMatchObject({ nodes: ["A", "C"], durationMinutes: 7 });
});

test("isochrones use network travel times and partial edges to produce map contours", async () => {
	const nodes = dataset(["id", "lon", "lat"]);
	const edges = dataset(["from", "to", "duration_min"]);
	nodes.write([["A", 0, 0], ["B", 2, 0], ["C", 0, 2], ["isolated", 0.1, 0.1]]);
	edges.write([["A", "B", 4], ["A", "C", 8]]);
	const input = { nodesDatasetRid: nodes.rid, edgesDatasetRid: edges.rid, origin: "A" };
	const result = await post("isochrones", { ...input, contoursMinutes: [8, 2, 4] });
	expect(result.status).toBe(200);
	expect(result.data).toEqual({ type: "FeatureCollection", features: [
		{ type: "Feature", properties: { minutes: 2, reachableNodes: ["A"] }, geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [0, 0.5], [0, 0]]] } },
		{ type: "Feature", properties: { minutes: 4, reachableNodes: ["A", "B"] }, geometry: { type: "Polygon", coordinates: [[[0, 0], [2, 0], [0, 1], [0, 0]]] } },
		{ type: "Feature", properties: { minutes: 8, reachableNodes: ["A", "B", "C"] }, geometry: { type: "Polygon", coordinates: [[[0, 0], [2, 0], [0, 2], [0, 0]]] } },
	] });
	expect((await post("isochrones", { ...input, contoursMinutes: [-1] })).status).toBe(400);
});
