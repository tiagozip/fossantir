import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";
import { pageObjectSet } from "../services/object-set-service";

registerExtraSeed();
await loadServices();

test("bbox computes extrema of selected object set geometry", async () => {
	const definition = { type: "base", base: { objectTypeId: "tracked_assets" } };
	const property = "ri.ontology.main.property.tracked_assets.location";
	const page = await pageObjectSet(definition, [], 1000);
	const points = page.objects.map((object) => object.properties[property]).filter((value) => value?.type === "geoPoint").map((value) => value.geoPoint);
	expect(points.length).toBeGreaterThan(1);
	const call = async (properties: string[]) => {
		const url = new URL("/opus-server/api/bbox/compute", "http://localhost");
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ objectSet: { type: "definition", definition }, geometryPropertyTypeRids: properties }) }), url, url.pathname);
		expect(response?.status).toBe(200);
		return response!.json();
	};
	expect(await call([property])).toEqual({ type: "MultiPoint", coordinates: [[Math.min(...points.map((point) => point.longitude)), Math.min(...points.map((point) => point.latitude))], [Math.max(...points.map((point) => point.longitude)), Math.max(...points.map((point) => point.latitude))]] });
	expect(await call(["missing"])).toEqual({ type: "MultiPoint", coordinates: [] });
});
