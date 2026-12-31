import { expect, test } from "bun:test";
import mapRendering from "../services/map-rendering-service";

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/map-rendering-service/api${path}`);
	const response = await mapRendering.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled PUT ${path}`);
	return { status: response.status, data: await response.json() };
};

test("renderer v2 search derives renderers from geo sources and load resolves references", async () => {
	const searched = await call("/renderer-v2/search", {
		includeFunctions: true,
		pageToken: null,
	});
	expect(searched.status).toBe(200);
	expect(searched.data.renderers.length).toBeGreaterThan(0);
	const renderer = searched.data.renderers[0];
	expect(renderer.datasetRid).toStartWith("ri.foundry.main.dataset.");
	expect(renderer.tiles[0]).toContain(encodeURIComponent(renderer.datasetRid));

	const filtered = await call("/renderer-v2/search", {
		inputType: renderer.inputType,
		includeFunctions: false,
	});
	expect(filtered.data.renderers.length).toBeGreaterThan(0);
	expect(filtered.data.renderers.every((item: { inputType: unknown }) => JSON.stringify(item.inputType) === JSON.stringify(renderer.inputType))).toBe(true);

	const loaded = await call("/renderer-v2/load", {
		renderers: [{ rid: renderer.rid, version: renderer.version }, "ri.map-rendering-service.main.renderer.missing", { rid: renderer.rid, version: "9.9.9" }],
	});
	expect(loaded.status).toBe(200);
	expect(loaded.data.renderers[0]).toEqual(renderer);
	expect(loaded.data.renderers[1]).toBeNull();
	expect(loaded.data.renderers[2]).toBeNull();
	const unresolved = await call("/renderer-v2/load", { renderers: [{ rid: renderer.rid, version: "0.0.0" }] });
	expect(unresolved.data.renderers).toEqual([null]);
	const missing = await call("/renderer-v2/search", { inputType: { type: "objectType", objectType: "ri.missing" } });
	expect(missing.data.renderers).toEqual([]);
});
