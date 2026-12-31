import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { encodeTile } from "../lib/geo-tiles";
import { attachPolicy, clearPolicies } from "../lib/rlp-eval";
import mapRenderingService from "../services/map-rendering-service";
import { mapRenderingTiles, opusObjectTiles } from "../services/map-tiles";

type Decoded = {
	name: string;
	extent: number;
	keys: string[];
	values: unknown[];
	features: { id: number; type: number; tags: number[]; geometry: number[] }[];
};

const readVarint = (bytes: Uint8Array, state: { pos: number }) => {
	let result = 0;
	let shift = 0;
	while (true) {
		const byte = bytes[state.pos++];
		result += (byte & 0x7f) * 2 ** shift;
		if (byte < 0x80) return result;
		shift += 7;
	}
};

const fields = (bytes: Uint8Array) => {
	const state = { pos: 0 };
	const out: { field: number; value: number | Uint8Array }[] = [];
	while (state.pos < bytes.length) {
		const key = readVarint(bytes, state);
		const wire = key & 7;
		const field = key >> 3;
		if (wire === 0) out.push({ field, value: readVarint(bytes, state) });
		if (wire === 1) {
			out.push({ field, value: bytes.slice(state.pos, state.pos + 8) });
			state.pos += 8;
		}
		if (wire === 2) {
			const length = readVarint(bytes, state);
			out.push({ field, value: bytes.slice(state.pos, state.pos + length) });
			state.pos += length;
		}
	}
	return out;
};

const packed = (bytes: Uint8Array) => {
	const state = { pos: 0 };
	const out: number[] = [];
	while (state.pos < bytes.length) out.push(readVarint(bytes, state));
	return out;
};

const text = (bytes: number | Uint8Array) =>
	new TextDecoder().decode(bytes as Uint8Array);

const decode = (bytes: Uint8Array): Decoded[] =>
	fields(bytes)
		.filter((f) => f.field === 3)
		.map((layer) => {
			const parts = fields(layer.value as Uint8Array);
			return {
				name: text(parts.find((p) => p.field === 1)?.value ?? new Uint8Array()),
				extent: Number(parts.find((p) => p.field === 5)?.value),
				keys: parts.filter((p) => p.field === 3).map((p) => text(p.value)),
				values: parts
					.filter((p) => p.field === 4)
					.map((p) => {
						const [v] = fields(p.value as Uint8Array);
						if (v.field === 1) return text(v.value);
						if (v.field === 3)
							return new DataView((v.value as Uint8Array).buffer).getFloat64(0, true);
						return v.value === 1;
					}),
				features: parts
					.filter((p) => p.field === 2)
					.map((p) => {
						const f = fields(p.value as Uint8Array);
						return {
							id: Number(f.find((x) => x.field === 1)?.value),
							type: Number(f.find((x) => x.field === 3)?.value),
							tags: packed(f.find((x) => x.field === 2)?.value as Uint8Array),
							geometry: packed(f.find((x) => x.field === 4)?.value as Uint8Array),
						};
					}),
			};
		});

const call = async (
	service: { handle: (ctx: never) => unknown },
	method: string,
	pathAndQuery: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${pathAndQuery}`);
	const response = (await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	} as never)) as Response | undefined;
	if (!response) throw new Error(`unhandled ${pathAndQuery}`);
	return response;
};

const tileOf = async (response: Response) =>
	decode(new Uint8Array(await response.arrayBuffer()));

const props = (layer: Decoded, index: number) => {
	const { tags } = layer.features[index];
	const out: Record<string, unknown> = {};
	for (let i = 0; i < tags.length; i += 2)
		out[layer.keys[tags[i]]] = layer.values[tags[i + 1]];
	return out;
};

test("encodes points, lines and clockwise polygons as mvt v2", () => {
	const { bytes, count } = encodeTile(
		[
			{
				name: "shapes",
				features: [
					{ id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: { name: "origin", n: 2 } },
					{ id: 2, geometry: { type: "LineString", coordinates: [[-10, 0], [10, 0]] }, properties: {} },
					{
						id: 3,
						geometry: { type: "Polygon", coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
						properties: { ok: true },
					},
				],
			},
		],
		0,
		0,
		0,
	);
	expect(count).toBe(3);
	const [layer] = decode(bytes);
	expect(layer.name).toBe("shapes");
	expect(layer.extent).toBe(4096);
	expect(layer.features.map((f) => f.type)).toEqual([1, 2, 3]);
	expect(layer.features[0].geometry).toEqual([9, 4096, 4096]);
	expect(props(layer, 0)).toEqual({ name: "origin", n: 2 });
	expect(props(layer, 2)).toEqual({ ok: true });
	const polygon = layer.features[2].geometry;
	expect(polygon[0]).toBe(9);
	expect(polygon[3]).toBe(2 | (3 << 3));
	expect(polygon.at(-1)).toBe(15);
	const zz = (n: number) => (n >> 1) ^ -(n & 1);
	let x = zz(polygon[1]);
	let y = zz(polygon[2]);
	const ring = [[x, y]];
	for (let i = 4; i < 10; i += 2) {
		x += zz(polygon[i]);
		y += zz(polygon[i + 1]);
		ring.push([x, y]);
	}
	let area = 0;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
	expect(area).toBeGreaterThan(0);
});

test("dataset tiles draw seed airports from lat and lon", async () => {
	const response = await call(
		mapRenderingTiles,
		"GET",
		"/map-rendering-service/api/tiles/ri.foundry.main.dataset.airports/0/0/0.mvt",
	);
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toBe("application/vnd.mapbox-vector-tile");
	const layers = await tileOf(response);
	expect(layers.map((l) => l.name)).toEqual(["airports", "default"]);
	const [layer] = layers;
	expect(layer.features.length).toBeGreaterThanOrEqual(6);
	expect(layer.features.every((f) => f.type === 1)).toBe(true);
	const codes = layer.features.map((_, i) => props(layer, i).code);
	expect(codes).toContain("JFK");
	expect(codes).toContain("SEA");
});

test("tiles enforce the current caller's row policy", async () => {
	const rid = "ri.foundry.main.dataset.airports";
	const path = `/map-rendering-service/api/tiles/${rid}/0/0/0.mvt`;
	const reader = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
	attachPolicy(rid, "gps:view", { condition: { type: "false" } });
	try {
		const unrestricted = await userContext.run(fallbackUser, () => call(mapRenderingTiles, "GET", path));
		expect((await tileOf(unrestricted)).flatMap((layer) => layer.features).length).toBeGreaterThan(0);
		const restricted = await userContext.run(reader, () => call(mapRenderingTiles, "GET", path));
		expect(restricted.status).toBe(200);
		expect((await tileOf(restricted)).flatMap((layer) => layer.features)).toEqual([]);
	} finally {
		clearPolicies(rid);
	}
});

test("tiles outside the data are empty and bad coordinates are rejected", async () => {
	const empty = await tileOf(
		await call(
			mapRenderingTiles,
			"GET",
			"/map-rendering-service/api/tiles/ri.foundry.main.dataset.airports/6/60/60.mvt",
		),
	);
	expect(empty[0].features).toEqual([]);
	const bad = await call(
		mapRenderingTiles,
		"GET",
		"/map-rendering-service/api/tiles/ri.foundry.main.dataset.airports/2/9/0.mvt",
	);
	expect(bad.status).toBe(400);
	const missing = await call(
		mapRenderingTiles,
		"GET",
		"/map-rendering-service/api/tiles/ri.foundry.main.dataset.nope/0/0/0.mvt",
	);
	expect(missing.status).toBe(404);
});

test("object type tiles use property rids and draw derived shapes", async () => {
	const response = await call(
		opusObjectTiles,
		"GET",
		"/opus-server/api/tiles/v1/ri.ontology.main.object-type.flights/0/0/0.mvt?geometry=ri.ontology.main.property.flights.route&naming=RID&backend=OSS",
	);
	const layers = await tileOf(response);
	expect(layers.map((l) => l.name)).toEqual(["default", "ri.ontology.main.object-type.flights"]);
	expect(layers[0].features.length).toBe(3);
	expect(layers[0].features.every((f) => f.type === 2)).toBe(true);
	expect(layers[0].keys).toContain("ri.ontology.main.property.flights.origin");
	const areas = await tileOf(
		await call(
			opusObjectTiles,
			"GET",
			"/opus-server/api/tiles/v1/ri.ontology.main.object-type.areas_of_interest/0/0/0.mvt?geometry=ri.ontology.main.property.areas_of_interest.boundary",
		),
	);
	expect(areas[0].features.length).toBeGreaterThan(0);
	expect(areas[0].features.every((f) => f.type === 3)).toBe(true);
	const assets = await tileOf(
		await call(
			opusObjectTiles,
			"GET",
			"/opus-server/api/tiles/v1/ri.ontology.main.object-type.tracked_assets/0/0/0.mvt?geometry=ri.ontology.main.property.tracked_assets.lat",
		),
	);
	expect(assets[0].features.length).toBeGreaterThan(0);
	expect(assets[0].features.every((f) => f.type === 1)).toBe(true);
});

test("seed renderers are registered and render executes them", async () => {
	const search = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/renderer-v2/search", {
			inputType: { type: "objectType", objectType: "ri.ontology.main.object-type.airports" },
		})
	).json();
	expect(search.functions).toEqual([]);
	expect(search.renderers.map((r: { geometryField: string }) => r.geometryField)).toEqual(["location"]);
	const rid = search.renderers[0].rid;
	const loaded = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/renderer-v2/load", {
			renderers: [{ rid }, { rid: "ri.unknown" }],
		})
	).json();
	expect(loaded.renderers[0].rid).toBe(rid);
	expect(loaded.renderers[1]).toBeNull();
	const rendered = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/renderV2", {
			inputs: [{ type: "objectType", objectType: "ri.ontology.main.object-type.areas_of_interest" }],
			geometryField: "boundary",
		})
	).json();
	expect(rendered.layers).toHaveLength(1);
	expect(rendered.layers[0].geometryTypes).toEqual(["Polygon"]);
	expect(rendered.layers[0].featureCount).toBeGreaterThan(0);
	expect(rendered.layers[0].source.tiles[0]).toContain("/map-rendering-service/api/tiles/");
	const renderedLegacy = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/render", { renderers: [rid] })
	).json();
	expect(renderedLegacy.layers).toHaveLength(1);
	expect(renderedLegacy.layers[0].renderer.rid).toBe(rid);
	expect(renderedLegacy.layers[0].featureCount).toBeGreaterThan(0);
	const empty = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/render", {})
	).json();
	expect(empty).toEqual({ layers: [], renderers: [] });
	const legacySearch = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/searchRenderers", {
			inputType: { type: "objectType", objectType: "ri.ontology.main.object-type.airports" },
		})
	).json();
	expect(legacySearch.renderers.map((entry: { rid: string }) => entry.rid)).toContain(rid);
	const missingSearch = await (
		await call(mapRenderingService, "PUT", "/map-rendering-service/api/searchRenderers", {
			inputType: { type: "objectType", objectType: "missing" },
		})
	).json();
	expect(missingSearch.renderers).toEqual([]);
});
