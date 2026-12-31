import { expect, test } from "bun:test";
import mapRenderingApi from "../services/map-rendering-api";
import service from "../services/map-rendering-service";
import { allObjectTypes } from "../services/ontology-metadata";

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost/map-rendering-service/api${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return {
		status: response.status,
		data: response.status === 204 ? undefined : await response.json(),
	};
};

const objectType = (name: string) => ({ type: "objectType", objectType: name });
const item = (color: string, extra: Record<string, unknown> = {}) => ({
	content: { type: "geometry", geometry: { color, ...extra } },
	inputType: objectType("ri.a"),
});
const successOf = (
	data: {
		resolved: {
			items: Record<
				string,
				{ state: { success: { definition: unknown } } }
			>;
		};
	},
	key: string,
) => data.resolved.items[key].state.success.definition;

test("defaults update feeds literal and stored inheritance", async () => {
	const input = objectType("ri.test.inherit");
	const update = await call("POST", "/renderer-set/defaults/update", {
		inputType: input,
		definition: {
			inputType: input,
			items: { base: item("red", { width: 2 }), gone: item("blue") },
		},
	});
	expect(update.status).toBe(204);

	const stored = await call("POST", "/renderer-set/stored/create", {
		definition: {
			inputType: input,
			inherit: [{ type: "defaults", defaults: { inputType: input } }],
			items: { extra: item("green") },
			itemPatches: { base: { content: { geometry: { color: "pink" } } } },
		},
	});
	expect(stored.status).toBe(200);

	const loaded = await call("PUT", "/renderer-set/load", {
		ref: {
			type: "literal",
			literal: {
				inputType: input,
				inherit: [{ type: "stored", stored: stored.data.rid }],
				items: {},
				itemPatches: { extra: { content: { geometry: { width: 5 } } } },
				itemRemovals: ["gone"],
			},
		},
	});
	expect(loaded.status).toBe(200);
	expect(loaded.data.resolved.errors).toEqual({});
	expect(Object.keys(loaded.data.resolved.items).sort()).toEqual([
		"base",
		"extra",
	]);
	expect(successOf(loaded.data, "base").content.geometry).toEqual({
		color: "pink",
		width: 2,
	});
	expect(successOf(loaded.data, "extra").content.geometry).toEqual({
		color: "green",
		width: 5,
	});
	expect(successOf(loaded.data, "base").inputType).toEqual(objectType("ri.a"));
});

test("inheritance reports missing parents, bad patches and cycles per slot", async () => {
	const input = objectType("ri.test.errors");
	const missing = await call("PUT", "/renderer-set/load", {
		ref: {
			type: "literal",
			literal: {
				inputType: input,
				inherit: [{ type: "stored", stored: "ri.nope" }],
				itemPatches: { ghost: {} },
			},
		},
	});
	expect(missing.status).toBe(200);
	expect(missing.data.resolved.errors["inherit.0"].type).toBe(
		"rendererSetNotFound",
	);
	expect(missing.data.resolved.errors.ghost.type).toBe("patchTargetNotFound");

	await call("POST", "/renderer-set/defaults/update", {
		inputType: input,
		definition: {
			inputType: input,
			inherit: [{ type: "defaults", defaults: { inputType: input } }],
			items: { solo: item("black") },
		},
	});
	const cyclic = await call("PUT", "/renderer-set/load", {
		ref: { type: "defaults", defaults: { inputType: input } },
	});
	expect(cyclic.status).toBe(200);
	expect(cyclic.data.resolved.errors["inherit.0"].type).toBe(
		"circularInheritance",
	);
	expect(Object.keys(cyclic.data.resolved.items)).toEqual(["solo"]);
});

test("stored create and defaults update validate definitions", async () => {
	const bad = await call("POST", "/renderer-set/stored/create", {
		definition: { items: [] },
	});
	expect(bad.status).toBe(400);
	const badRef = await call("POST", "/renderer-set/stored/create", {
		definition: { inherit: [{ type: "weird" }] },
	});
	expect(badRef.status).toBe(400);
	const noType = await call("POST", "/renderer-set/defaults/update", {
		definition: { items: {} },
	});
	expect(noType.status).toBe(400);
	const alias = await call("POST", "/renderer-set/stored/create", {
		rendererSet: { items: {} },
	});
	expect(alias.status).toBe(200);
	expect(alias.data.rid).toStartWith("ri.map-rendering-service.");
});

test("loadBulk returns aligned sets and errors for unknown stored sets", async () => {
	const created = await call("POST", "/renderer-set/stored/create", {
		definition: { items: { one: item("red") } },
	});
	const bulk = await call("PUT", "/renderer-set/loadBulk", {
		refs: [
			{ type: "stored", stored: created.data.rid },
			{ type: "literal", literal: { items: { two: item("blue") } } },
		],
	});
	expect(bulk.status).toBe(200);
	expect(bulk.data.sets).toHaveLength(2);
	expect(Object.keys(bulk.data.sets[0].resolved.items)).toEqual(["one"]);
	expect(Object.keys(bulk.data.sets[1].resolved.items)).toEqual(["two"]);
	const missing = await call("PUT", "/renderer-set/loadBulk", {
		refs: [{ type: "stored", stored: "ri.nope" }],
	});
	expect(missing.status).toBe(404);
});

test("compatibility checks read the ontology", async () => {
	const objects = allObjectTypes();
	const geo = objects.find((object) =>
		Object.values(object.propertyTypes).some(
			(property) => property.type.type === "geohash",
		),
	);
	const plain = objects.find(
		(object) =>
			!Object.values(object.propertyTypes).some((property) =>
				["geohash", "geoshape"].includes(property.type.type),
			),
	);
	const bulk = await call("PUT", "/bulkCheckMrsCompatibility", {
		objectTypes: [geo?.rid, plain?.rid, "ri.unknown"].filter(Boolean),
		interfaceTypes: ["ri.iface"],
		objectSets: [],
	});
	expect(bulk.status).toBe(200);
	if (geo)
		expect(bulk.data.objectTypes[geo.rid].compatibility).toBe("WITHOUT_CONFIG");
	expect(bulk.data.objectTypes["ri.unknown"].compatibility).toBe("NEVER");
	expect(bulk.data.interfaceTypes["ri.iface"].compatibility).toBe("NEVER");

	if (!geo) return;
	const params = await call("PUT", "/propertyParameterCompatibility", {
		inputType: { type: "objectType", objectType: geo.rid },
		parameterTypes: [
			{ type: "string" },
			{ type: "geoShape" },
			{ type: "struct" },
		],
	});
	expect(params.status).toBe(200);
	expect(params.data.parameterTypes).toHaveLength(3);
	const rids = (index: number) =>
		params.data.parameterTypes[index].inputs.map(
			(input: {
				expression: { propertyValue: { property: { property: string } } };
			}) => input.expression.propertyValue.property.property,
		);
	expect(rids(0).length).toBeGreaterThan(0);
	expect(rids(1).length).toBeGreaterThan(0);
	expect(rids(2)).toEqual([]);
	const stringProps = Object.values(geo.propertyTypes)
		.filter((property) => property.type.type === "string")
		.map((property) => property.rid);
	expect(rids(0).sort()).toEqual(stringProps.sort());
});

test("the api alias delegates to the same handlers", async () => {
	const renderRes = await call("PUT", "/render", {});
	expect(renderRes?.status).toBe(200);
	expect(renderRes?.data).toEqual({ layers: [], renderers: [] });
	const renderV2Res = await call("PUT", "/renderV2", {});
	expect(renderV2Res?.status).toBe(200);
	expect(renderV2Res?.data).toEqual({ layers: [], renderers: [] });
	const url = new URL(
		"http://localhost/map-rendering-service/api/propertyParameterCompatibility",
	);
	const response = await mapRenderingApi.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path: url.pathname,
		method: "PUT",
		body: async () => ({ parameterTypes: [{ type: "string" }] }),
	});
	expect((await response?.json())?.parameterTypes).toEqual([{ inputs: [] }]);
});

test("object icons resolve to generic symbols derived from seed object types", async () => {
	const type = allObjectTypes()[0];
	const missing = await call("PUT", "/symbols/objects/icons", {
		objects: [{ type: "rid", rid: "ri.unknown" }],
	});
	expect(missing.data.icons).toEqual([null]);
	const { data } = await call("PUT", "/symbols/objects/icons", {
		objects: [
			{ type: "rid", rid: `ri.phonograph2-objects.main.object.${type.apiName}.1` },
		],
	});
	const id = data.icons[0].result.icon.symbol.generic;
	expect(data.icons[0].result.type).toBe("icon");
	expect(id).toBe(`object-type.${type.apiName}`);
	const url = new URL(
		`http://localhost/map-rendering-service/api/symbols/generic/${encodeURIComponent(id)}?size=24`,
	);
	const response = await service.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
	expect(response?.headers.get("content-type")).toBe("image/svg+xml");
	const svg = await response?.text();
	expect(svg).toContain('width="24"');
	expect(svg).toContain(type.displayMetadata.icon.blueprint.color);
	const inspect = await call("GET", `/symbols/generic/${encodeURIComponent(id)}/inspect`);
	expect(inspect.data.objectTypeRid).toBe(type.rid);
	expect((await call("GET", "/symbols/generic/nope")).status).toBe(404);
});

test("function renderer specs resolve registered functions", async () => {
	const rid = "ri.function-registry.main.function.sum-order-amounts";
	const empty = await call("PUT", "/loadFunctionRendererSpecs", {});
	expect(empty.data).toEqual({ specs: [] });
	const latest = await call("PUT", "/loadFunctionRendererSpecs", {
		functions: [rid, { functionRid: rid, version: "1.0.0" }],
	});
	expect(latest.status).toBe(200);
	expect(latest.data.specs.map((spec: { version: string }) => spec.version)).toEqual(["1.1.0", "1.0.0"]);
	expect(latest.data.specs[0].displayName).toBe("Sum order amounts");
	expect(latest.data.specs[0].inputs.map((input: { name: string }) => input.name)).toEqual(["amounts", "discountRate"]);
	expect(latest.data.specs[1].inputs).toHaveLength(1);
	const single = await call("PUT", "/loadFunctionRendererSpecs", { functionRid: rid, version: "1.2.0-rc1" });
	expect(single.data.specs[0].version).toBe("1.2.0-rc1");
	const badVersion = await call("PUT", "/loadFunctionRendererSpecs", { functions: [{ functionRid: rid, version: "9.9.9" }] });
	expect(badVersion.status).toBe(404);
	const missing = await call("PUT", "/loadFunctionRendererSpecs", { functions: ["ri.nope"] });
	expect(missing.status).toBe(404);
	expect(missing.data.errorName).toBe("MapRenderingService:FunctionNotFound");
});

test("stored set load matches the map layer client read path", async () => {
	const input = objectType("ri.test.layer");
	const created = await call("POST", "/renderer-set/stored/create", {
		definition: {
			inputType: input,
			inherit: [{ type: "stored", stored: "ri.missing.parent" }],
			items: { a: item("#123456") },
			itemPatches: {},
			itemRemovals: [],
		},
	});
	expect(created.status).toBe(200);
	const loaded = await call("PUT", "/renderer-set/load", {
		ref: { type: "stored", stored: created.data.rid },
		loadLevel: ["DEFINITION", "RESOLVED"],
	});
	expect(loaded.status).toBe(200);
	const errorTypes = Object.entries(loaded.data.resolved.errors).map(
		([, error]) => (error as { type: string }).type,
	);
	expect(errorTypes).toEqual(["rendererSetNotFound"]);
	const items = Object.entries(
		loaded.data.resolved.items as Record<
			string,
			{ state: { type: string; success: { definition: unknown } } }
		>,
	)
		.filter(([, entry]) => entry.state.type === "success")
		.map(([key, entry]) => [key, entry.state.success.definition]);
	expect(items).toEqual([["a", item("#123456")]]);
});
