import { expect, test } from "bun:test";
import { commitCsv, createDatasetAt, toCsv } from "../lib/dataset-write";
import { flush, objectTypeDefs } from "../lib/store";
import service from "../services/ontology-v2-objects";

const fields = [
	{ name: "id", type: "STRING", nullable: false },
	{ name: "lat", type: "DOUBLE", nullable: true },
	{ name: "lon", type: "DOUBLE", nullable: true },
	{ name: "status", type: "STRING", nullable: true },
];
const id = `geo_${crypto.randomUUID().replaceAll("-", "")}`;
const datasetRid = createDatasetAt(`/${id}`);
objectTypeDefs.push({ id, rid: `ri.ontology.main.object-type.${id}`, datasetRid, primaryKey: "id", properties: fields });
const points = [
	["origin", 0, 0, "active"],
	["near", 0, 0.01, "active"],
	["hole", 1, 1, "active"],
	["edge", 2, 0, "idle"],
	["far", 20, 20, "active"],
	["east", 0, 179.9, "active"],
	["west", 0, -179.9, "idle"],
	["missing", null, null, "idle"],
];
const write = async (rows: unknown[][]) => {
	commitCsv(datasetRid, "master", "SNAPSHOT", toCsv(fields.map((f) => f.name), rows), fields);
	await flush();
};
await write(points);
const search = async (where: unknown, extra = {}, count = false) => {
	const path = `/api/v2/ontologies/fossantir/objects/${id}/${count ? "count" : "search"}`;
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ req: new Request(url, { method: "POST" }), path, url, method: "POST", body: async () => ({ where, ...extra }) });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};
const ids = async (where: unknown) => {
	const result = await search(where, { orderBy: { fields: [{ field: "id", direction: "asc" }] } });
	expect(result.status).toBe(200);
	return result.data.data.map((item: { id: string }) => item.id);
};
const point = (lon: number, lat: number) => ({ type: "Point", coordinates: [lon, lat] });
const distance = (n: number, unit = "METERS") => ({ type: "withinDistanceOf", field: "location", value: { center: point(0, 0), distance: { value: n, unit } } });
const polygon = { type: "withinPolygon", field: "location", value: { type: "Polygon", coordinates: [
	[[-2, -2], [2, -2], [2, 2], [-2, 2], [-2, -2]],
	[[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5], [0.5, 0.5]],
] } };

test("geometry searches filter persisted objects by polygon holes and point distance", async () => {
	expect(await ids(polygon)).toEqual(["edge", "near", "origin"]);
	expect(await ids(distance(1200))).toEqual(["near", "origin"]);
	expect(await ids(distance(1.2, "KILOMETERS"))).toEqual(["near", "origin"]);
	expect(await ids(distance(0))).toEqual(["origin"]);
	expect(await ids({ type: "and", value: [polygon, { type: "eq", field: "status", value: "active" }] })).toEqual(["near", "origin"]);
	expect(await ids({ type: "not", value: polygon })).toEqual(["east", "far", "hole", "missing", "west"]);
	const count = await search(polygon, {}, true);
	expect(count.status).toBe(200);
	expect(count.data.count).toBe("3");
});

test("geometry searches paginate after filtering and support dateline bounding boxes", async () => {
	const box = { type: "withinBoundingBox", propertyIdentifier: { type: "property", apiName: "location" }, value: { topLeft: point(170, 10), bottomRight: point(-170, -10) } };
	expect(await ids(box)).toEqual(["east", "west"]);
	const first = await search(polygon, { pageSize: 2, orderBy: { fields: [{ field: "id", direction: "asc" }] } });
	expect(first.status).toBe(200);
	expect(first.data.totalCount).toBe("3");
	expect(first.data.data.map((item: { id: string }) => item.id)).toEqual(["edge", "near"]);
	const next = await search(polygon, { pageSize: 2, pageToken: first.data.nextPageToken, orderBy: { fields: [{ field: "id", direction: "asc" }] } });
	expect(next.data.data.map((item: { id: string }) => item.id)).toEqual(["origin"]);
	expect(next.data.nextPageToken).toBeUndefined();
});

test("geometry searches reflect new snapshots rather than cached positions", async () => {
	try {
		await write(points.map((row) => row[0] === "far" ? ["far", 0, 0, "active"] : row));
		expect(await ids(distance(0))).toEqual(["far", "origin"]);
	} finally {
		await write(points);
	}
	expect(await ids(distance(0))).toEqual(["origin"]);
});

test("geometry searches reject malformed geometry and unknown fields", async () => {
	for (const where of [
		{ ...distance(1), value: { center: point(0, 91), distance: { value: 1, unit: "METERS" } } },
		distance(-1),
		distance(1, "BANANAS"),
		{ ...polygon, value: { type: "Polygon", coordinates: [[[0, 0], [1, 1]]] } },
		{ ...polygon, field: "unknown" },
		{ ...polygon, propertyIdentifier: { type: "property", apiName: "location" } },
	]) {
		const result = await search(where);
		expect(result.status).toBe(400);
		expect(result.data.errorCode).toBe("INVALID_ARGUMENT");
	}
});
