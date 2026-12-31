import { expect, test } from "bun:test";
import {
	buildManifest,
	bumpVersion,
	classifyChange,
	type Manifest,
	type PackageResource,
} from "../lib/marketplace-package";
import marketplace from "../services/marketplace";

const demo = (): PackageResource[] => [
	{
		rid: "ri.dataset.orders",
		kind: "dataset",
		name: "Orders",
		schema: [
			{ name: "id", type: "STRING" },
			{ name: "total", type: "DOUBLE" },
		],
	},
	{
		rid: "ri.ot.order",
		kind: "objectType",
		name: "Order",
		properties: { id: "string", total: "double" },
		backingDatasets: ["ri.dataset.orders"],
		actions: ["ri.action.cancel"],
	},
	{
		rid: "ri.action.cancel",
		kind: "action",
		name: "Cancel order",
		parameters: [{ name: "order", type: "objectRid" }],
		objectTypes: ["ri.ot.order"],
	},
	{ rid: "ri.dataset.unrelated", kind: "dataset", name: "Unrelated" },
];

const built = (resources: PackageResource[], roots = ["ri.ot.order"]) => {
	const result = buildManifest(resources, roots);
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	return result.manifest;
};

test("packages an object type with its dataset and action into a block graph", () => {
	const manifest = built(demo());
	expect(manifest.blocks.map((block) => block.id)).toEqual([
		"block:ri.action.cancel",
		"block:ri.dataset.orders",
		"block:ri.ot.order",
	]);
	const byId = Object.fromEntries(
		manifest.blocks.map((block) => [block.id, block]),
	);
	expect(byId["block:ri.ot.order"].inputs).toEqual([
		"action:ri.action.cancel",
		"dataset:ri.dataset.orders",
	]);
	expect(byId["block:ri.action.cancel"].inputs).toEqual([
		"objectType:ri.ot.order",
	]);
	expect(byId["block:ri.dataset.orders"].outputs).toEqual([
		"dataset:ri.dataset.orders",
	]);
	expect(byId["block:ri.dataset.orders"].signature).toEqual({
		id: "STRING",
		total: "DOUBLE",
	});
	expect(manifest.outputShapes).toHaveLength(3);
	expect(manifest.inputShapes).toEqual([]);
});

test("manifest hash is stable across ordering and changes with content", () => {
	const first = built(demo());
	const reordered = built([...demo()].reverse());
	expect(reordered.hash).toBe(first.hash);
	expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
	const edited = demo();
	edited[1].name = "Order renamed";
	expect(built(edited).hash).not.toBe(first.hash);
});

test("missing dependencies and unknown roots are reported", () => {
	const missing = demo().filter((resource) => resource.rid !== "ri.dataset.orders");
	const result = buildManifest(missing, ["ri.ot.order", "ri.ot.ghost"]);
	expect(result.ok).toBe(false);
	if (result.ok) return;
	expect(result.errors.map((error) => error.code).sort()).toEqual([
		"MISSING_DEPENDENCY",
		"UNKNOWN_ROOT",
	]);
	expect(
		result.errors.find((error) => error.code === "MISSING_DEPENDENCY"),
	).toMatchObject({
		rid: "ri.ot.order",
		field: "backingDatasets",
		dependency: "ri.dataset.orders",
	});
	expect(buildManifest(demo(), []).ok).toBe(false);
});

test("external datasets become set inputs instead of blocks", () => {
	const resources = demo();
	resources[0].external = true;
	const manifest = built(resources);
	expect(manifest.inputShapes.map((shape) => shape.id)).toEqual([
		"dataset:ri.dataset.orders",
	]);
	expect(manifest.blocks.map((block) => block.id)).not.toContain(
		"block:ri.dataset.orders",
	);
});

test("workshop modules and pipelines pull in their dependencies", () => {
	const resources: PackageResource[] = [
		...demo(),
		{
			rid: "ri.module.orders",
			kind: "workshopModule",
			objectTypes: ["ri.ot.order"],
		},
		{
			rid: "ri.pipeline.load",
			kind: "pipeline",
			inputDatasets: ["ri.dataset.unrelated"],
			outputDatasets: ["ri.dataset.orders"],
		},
	];
	expect(built(resources, ["ri.module.orders"]).blocks).toHaveLength(4);
	const pipeline = built(resources, ["ri.pipeline.load"]);
	expect(pipeline.blocks.map((block) => block.id)).toEqual([
		"block:ri.dataset.orders",
		"block:ri.dataset.unrelated",
		"block:ri.pipeline.load",
	]);
});

test("version bumps follow breaking, additive and patch rules", () => {
	const v1 = built(demo());
	expect(classifyChange(undefined, v1)).toBe("initial");
	expect(bumpVersion(undefined, "initial")).toBe("1.0.0");
	expect(classifyChange(v1, built(demo()))).toBe("none");

	const renamed = demo();
	renamed[1].name = "Order renamed";
	expect(classifyChange(v1, built(renamed))).toBe("patch");

	const added = demo();
	added[0].schema = [
		...(added[0].schema as unknown[]),
		{ name: "currency", type: "STRING" },
	];
	expect(classifyChange(v1, built(added))).toBe("minor");

	const retyped = demo();
	retyped[0].schema = [
		{ name: "id", type: "STRING" },
		{ name: "total", type: "STRING" },
	];
	expect(classifyChange(v1, built(retyped))).toBe("major");

	const dropped = demo();
	dropped[1].actions = [];
	expect(classifyChange(v1, built(dropped, ["ri.ot.order"]))).toBe("major");

	const external = demo();
	external[0].external = true;
	expect(classifyChange(v1, built(external))).toBe("major");

	expect(bumpVersion("1.2.3", "major")).toBe("2.0.0");
	expect(bumpVersion("1.2.3", "minor")).toBe("1.3.0");
	expect(bumpVersion("1.2.3", "patch")).toBe("1.2.4");
	expect(bumpVersion("1.2.3", "none")).toBe("1.2.3");
});

const call = async (method: string, rest: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${rest}`);
	const req = new Request(url, { method });
	const response = await marketplace.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => payload ?? {},
	});
	return { status: response?.status, body: await response?.json() };
};

test("packaging routes create products, add versions, list and fetch manifests", async () => {
	const id = `demo-${crypto.randomUUID().slice(0, 8)}`;
	const created = await call("POST", "/packaging/products", {
		id,
		name: "Demo orders",
	});
	expect(created.status).toBe(201);
	expect(created.body.latestVersion).toBeNull();
	expect((await call("POST", "/packaging/products", { id, name: "x" })).status).toBe(409);
	expect((await call("POST", "/packaging/products", {})).status).toBe(400);

	const invalid = await call("POST", `/packaging/products/${id}/versions`, {
		resources: [demo()[1]],
		roots: ["ri.ot.order"],
	});
	expect(invalid.status).toBe(400);
	expect(invalid.body.parameters.errors[0].code).toBe("MISSING_DEPENDENCY");

	const first = await call("POST", `/packaging/products/${id}/versions`, {
		resources: demo(),
		roots: ["ri.ot.order"],
	});
	expect(first.status).toBe(201);
	expect(first.body.version).toBe("1.0.0");
	expect(first.body.manifest.blocks).toHaveLength(3);

	const repeat = await call("POST", `/packaging/products/${id}/versions`, {
		resources: demo(),
		roots: ["ri.ot.order"],
	});
	expect(repeat.status).toBe(409);

	const additive = demo();
	additive[0].schema = [
		...(additive[0].schema as unknown[]),
		{ name: "currency", type: "STRING" },
	];
	const second = await call("POST", `/packaging/products/${id}/versions`, {
		resources: additive,
		roots: ["ri.ot.order"],
	});
	expect(second.body.version).toBe("1.1.0");
	expect(second.body.change).toBe("minor");

	const retyped = demo();
	retyped[0].schema = [{ name: "id", type: "STRING" }];
	const third = await call("POST", `/packaging/products/${id}/versions`, {
		resources: retyped,
		roots: ["ri.ot.order"],
	});
	expect(third.body.version).toBe("2.0.0");

	const list = await call("GET", `/packaging/products/${id}/versions`);
	expect(list.body.versions.map((v: { version: string }) => v.version)).toEqual([
		"1.0.0",
		"1.1.0",
		"2.0.0",
	]);
	const manifest = (await call(
		"GET",
		`/packaging/products/${id}/versions/1.0.0/manifest`,
	)).body as Manifest;
	expect(manifest.hash).toBe(first.body.manifest.hash);
	expect(
		(await call("GET", `/packaging/products/${id}/versions/9.9.9/manifest`))
			.status,
	).toBe(404);
	expect((await call("GET", "/packaging/products/missing")).status).toBe(404);
	const products = await call("GET", "/packaging/products");
	expect(
		products.body.values.find((p: { id: string }) => p.id === id).latestVersion,
	).toBe("2.0.0");
});
