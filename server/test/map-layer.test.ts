import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { resources } from "../lib/store";
import mapLayer from "../services/map-layer";

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/opus-server/api${path}`);
	const response = await mapLayer.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return {
		status: response.status,
		data: response.status === 204 ? undefined : await response.json(),
	};
};

const folder = resources.find((item) => item.type === "compass-project");
const layer = {
	previewViewport: {
		center: { latitude: 1, longitude: 2 },
		zoom: 3,
		pitch: 0,
		bearing: 0,
	},
	description: "first",
	layerDefinition: [{ type: "mapboxStyleDefinition", id: "a" }],
};

test("map layers round trip through create, get and update", async () => {
	const created = await call("/map-layer/v1", "POST", {
		name: "layer one",
		parentFolderRid: folder?.rid,
		...layer,
	});
	expect(created.status).toBe(200);
	const rid = created.data.mapLayerRid as string;
	const resource = resources.find((item) => item.rid === rid);
	expect(resource?.type).toBe("opus-map-layer");
	expect(resource?.parent).toBe(folder?.rid);

	const opened = await call(`/map-layer/v1/${encodeURIComponent(rid)}`, "GET");
	expect(opened.status).toBe(200);
	expect(opened.data).toEqual(layer);

	const next = { ...layer, layerDefinition: [], description: "updated description" };
	const saved = await call(`/map-layer/v1/${encodeURIComponent(rid)}`, "PUT", next);
	expect(saved.status).toBe(204);
	const reopened = await call(`/map-layer/v1/${encodeURIComponent(rid)}`, "GET");
	expect(reopened.data.layerDefinition).toEqual([]);
	expect(await kvGet("opus-map-layer", rid)).toEqual(reopened.data);
	expect(resource?.description).toBe("updated description");
	const rows = await pg`select description from resources where rid = ${rid}`;
	expect(rows[0]?.description).toBe("updated description");
});

test("map layer routes reject unknown folders, bad bodies and unknown layers", async () => {
	expect(
		(
			await call("/map-layer/v1", "POST", {
				name: "x",
				parentFolderRid: "missing",
				...layer,
			})
		).status,
	).toBe(404);
	expect(
		(
			await call("/map-layer/v1", "POST", {
				name: "x",
				parentFolderRid: folder?.rid,
				description: "no definition",
			})
		).status,
	).toBe(400);
	expect((await call("/map-layer/v1/ri.opus.main.map-layer.missing", "GET")).status).toBe(
		400,
	);
	expect(
		(await call("/map-layer/v1/ri.opus.main.map-layer.missing", "PUT", layer)).status,
	).toBe(404);
});
