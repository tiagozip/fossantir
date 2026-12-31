import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import type { Ctx } from "../router";
import service from "../services/bounding-box";
import { pageObjectSet } from "../services/object-set-service";

registerExtraSeed();

const compute = async (input: unknown) => {
	const url = new URL("/opus-server/api/bbox/compute", "http://localhost");
	const response = await service.handle({ url, path: url.pathname, method: "POST", req: new Request(url, { method: "POST" }), body: async () => input } satisfies Ctx);
	expect(response).toBeDefined();
	return { status: response?.status, body: await response?.json() };
};

test("bounding boxes are computed from object geometry properties", async () => {
	const objectSet = { type: "base", base: { objectTypeId: "tracked_assets" } };
	const property = "ri.ontology.main.property.tracked_assets.location";
	const page = await pageObjectSet(objectSet, [], 1000);
	const points = page.objects.map((object) => object.properties[property]).filter((value) => value?.type === "geoPoint").map((value) => value.geoPoint);
	expect(points.length).toBeGreaterThan(1);
	const expected = [
		[Math.min(...points.map((p) => p.longitude)), Math.min(...points.map((p) => p.latitude))],
		[Math.max(...points.map((p) => p.longitude)), Math.max(...points.map((p) => p.latitude))],
	];
	const result = await compute({ objectSet: { type: "definition", definition: objectSet }, objectTypeRid: page.objects[0].objectTypeRid, geometryPropertyTypeRids: [property], executionMode: "PREFER_ACCURACY" });
	expect(result).toEqual({ status: 200, body: { type: "MultiPoint", coordinates: expected } });
	expect((await compute({ objectSet: { type: "definition", definition: objectSet }, geometryPropertyTypeRids: ["missing"] })).body.coordinates).toEqual([]);
	expect((await compute({ objectSet: { type: "definition", definition: objectSet }, objectTypeRid: "ri.ontology.main.object-type.absent", geometryPropertyTypeRids: [property] })).body).toEqual({ type: "MultiPoint", coordinates: [] });
	expect((await compute({})).status).toBe(400);
});
