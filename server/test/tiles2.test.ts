import { afterEach, expect, test } from "bun:test";
import { type Ctx, dispatch, loadServices } from "../router";
import tiles2, { tiles2Api } from "../services/tiles2";

const call = async (
	service: typeof tiles2,
	prefix: string,
	path: string,
	method = "GET",
	body: unknown = {},
) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	} as Ctx;
	const res = await service.handle(ctx);
	const { errorInstanceId, ...json } = (await res?.json()) ?? {};
	return { status: res?.status, body: json, hasInstanceId: typeof errorInstanceId === "string" };
};

const requests: [string, string, unknown][] = [
	["/source/config", "GET", {}],
	["/source/config2", "GET", {}],
	["/source/config", "PUT", { sources: ["a"] }],
	["/source/config2", "PUT", { sources: ["a", "b"] }],
	["/source/config2", "PUT", { sources: [1] }],
	["/source/config/a", "GET", {}],
	["/slippy/style.json", "GET", {}],
	["/slippy/a/tiles2-metadata.json", "GET", {}],
	["/slippy/a/layer.json", "GET", {}],
	["/slippy/a/3/1/2", "GET", {}],
];

for (const [path, method, body] of requests) {
	test(`legacy and current prefix agree on ${method} ${path}`, async () => {
		const legacy = await call(tiles2, "/gotham/api/tiles2", path, method, body);
		const current = await call(tiles2Api, "/tiles2/api", path, method, body);
		expect(legacy.status).toBeDefined();
		expect(legacy).toEqual(current);
	});
}

test("config2 listing has the fields the map loader reads", async () => {
	const res = await call(tiles2Api, "/tiles2/api", "/source/config2");
	expect(Object.keys(res.body)).toEqual(["successful", "errors"]);
	expect(res.body.errors).toEqual({});
});

test("unknown paths fall through", async () => {
	const url = new URL("http://localhost/gotham/api/tiles2/nope");
	const res = await tiles2.handle({
		path: url.pathname,
		url,
		method: "GET",
		req: new Request(url),
		body: async () => ({}),
	} as Ctx);
	expect(res).toBeUndefined();
});

const withEnv = async (env: Record<string, string>, run: () => Promise<void>) => {
	const saved = Object.keys(env).map((key) => [key, process.env[key]] as const);
	Object.assign(process.env, env);
	try {
		await run();
	} finally {
		for (const [key, value] of saved)
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
	}
};

const raw = async (path: string, method = "GET", body: unknown = {}) => {
	const url = new URL(`http://localhost/tiles2/api${path}`);
	return tiles2Api.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body,
	} as Ctx);
};

afterEach(() => {
	delete process.env.FOSSANTIR_TILES2_GRID;
	delete process.env.FOSSANTIR_TILES2_SOURCES;
});

test("grid source is advertised and served when enabled", async () => {
	await withEnv({ FOSSANTIR_TILES2_GRID: "on" }, async () => {
		const list = await (await raw("/source/config2"))?.json();
		const grid = list.successful["fossantir-grid"];
		expect(grid.slippyExt.supportedFormats).toEqual([
			{ tiling: "WEB_MERCATOR", dataFormat: "IMAGERY" },
		]);
		expect(grid.slippyExt.effectiveResolution).toBe(256);
		expect(Object.keys(await (await raw("/source/config"))?.json())).toEqual([
			"fossantir-grid",
		]);
		const one = await raw("/source/config/fossantir-grid");
		expect(one?.status).toBe(200);
		const bulk = await (
			await raw("/source/config2", "PUT", { sources: ["fossantir-grid", "x"] })
		)?.json();
		expect(Object.keys(bulk.successful)).toEqual(["fossantir-grid"]);
		expect(bulk.errors).toEqual({ x: "Source not found" });
		const meta = await (
			await raw("/slippy/fossantir-grid/tiles2-metadata.json")
		)?.json();
		expect(meta.maxZoom).toBe(22);
		const styled = await (
			await raw("/slippy/style.json?source=fossantir-grid")
		)?.json();
		expect(styled.version).toBe(8);
		expect(styled.sources["fossantir-grid"].tiles[0]).toBe(
			"http://localhost/tiles2/api/slippy/fossantir-grid/{z}/{x}/{y}?format=IMAGERY",
		);
		expect((await raw("/slippy/style.json?source=nope"))?.status).toBe(404);
		expect(
			(await raw("/slippy/fossantir-grid/layer.json"))?.status,
		).toBe(404);
	});
});

test("grid tiles are png images with the right size", async () => {
	await withEnv({ FOSSANTIR_TILES2_GRID: "on" }, async () => {
		const res = await raw("/slippy/fossantir-grid/3/2/1?format=IMAGERY");
		expect(res?.headers.get("content-type")).toBe("image/png");
		expect(res).toBeDefined();
		if (!res) throw new Error("expected grid tile response");
		const bytes = new Uint8Array(await res.arrayBuffer());
		expect([...bytes.slice(1, 4)]).toEqual([80, 78, 71]);
		const view = new DataView(bytes.buffer);
		expect(view.getUint32(16)).toBe(256);
		expect(view.getUint32(20)).toBe(256);
		const second = await raw("/slippy/fossantir-grid/3/2/1.png");
		expect(second?.status).toBe(200);
		expect((await raw("/slippy/fossantir-grid/3/8/1"))?.status).toBe(400);
		expect(
			(await raw("/slippy/fossantir-grid/3/1/1?format=MAPBOX_VECTOR_TILE"))
				?.status,
		).toBe(404);
	});
});

test("configured sources proxy their upstream tiles", async () => {
	const seen: string[] = [];
	const upstream = Bun.serve({
		port: 0,
		fetch: (request) => {
			seen.push(new URL(request.url).pathname);
			return new Response("tile-bytes", {
				headers: { "content-type": "image/jpeg" },
			});
		},
	});
	try {
		await withEnv(
			{
				FOSSANTIR_TILES2_GRID: "off",
				FOSSANTIR_TILES2_SOURCES: JSON.stringify([
					{
						id: "mirror",
						title: "Mirror",
						tiles: `http://localhost:${upstream.port}/t/{z}/{x}/{y}.jpg`,
						maxZoom: 12,
					},
					{ id: "bad id", tiles: "http://x/{z}/{x}/{y}" },
					{ id: "nozxy", tiles: "http://x/tile" },
				]),
			},
			async () => {
				const list = await (await raw("/source/config2"))?.json();
				expect(Object.keys(list.successful)).toEqual(["mirror"]);
				expect(list.successful.mirror.slippyExt.maxZoom).toBe(12);
				const res = await raw("/slippy/mirror/4/5/6");
				expect(res?.headers.get("content-type")).toBe("image/jpeg");
				expect(await res?.text()).toBe("tile-bytes");
				expect(seen).toEqual(["/t/4/5/6.jpg"]);
				expect((await raw("/slippy/mirror/13/1/1"))?.status).toBe(400);
			},
		);
	} finally {
		upstream.stop(true);
	}
});

test("the grid source can be switched off", async () => {
	await withEnv({ FOSSANTIR_TILES2_GRID: "off" }, async () => {
		expect(await (await raw("/source/config2"))?.json()).toEqual({
			successful: {},
			errors: {},
		});
		expect((await raw("/slippy/fossantir-grid/1/0/0"))?.status).toBe(404);
	});
});

test("the grid source is on by default", async () => {
	const list = await (await raw("/source/config"))?.json();
	expect(Object.keys(list)).toEqual(["fossantir-grid"]);
});

test("source encode returns an id that resolves to the same source", async () => {
	const encoded = await raw("/source/encode", "PUT", { sourceId: "fossantir-grid" });
	expect(encoded?.status).toBe(200);
	const id = await encoded?.json();
	expect(id).toBe(`s1.${Buffer.from("fossantir-grid").toString("base64url")}`);
	const config = await raw(`/source/config/${id}`);
	if (!config) throw new Error("encoded source was not handled");
	expect((await config.json()).title).toBe("Offline grid");
	expect((await raw("/source/encode", "PUT", { sourceId: "missing" }))?.status).toBe(404);
});

test("source encode distinguishes configured inputs and resolves their metadata", async () => {
	await withEnv(
		{
			FOSSANTIR_TILES2_GRID: "off",
			FOSSANTIR_TILES2_SOURCES: JSON.stringify([
				{ id: "north", title: "Northern tiles", tiles: "http://localhost/{z}/{x}/{y}", maxZoom: 8 },
				{ id: "south", title: "Southern tiles", tiles: "http://localhost/{z}/{x}/{y}", maxZoom: 12 },
			]),
		},
		async () => {
			await loadServices();
			const encode = async (input: unknown) => {
				const url = new URL("http://localhost/tiles2/api/source/encode");
				const req = new Request(url, { method: "PUT", body: JSON.stringify(input) });
				const res = await dispatch(req, url, url.pathname);
				expect(res?.status).toBe(200);
				return res?.json();
			};
			const north = await encode("north");
			const south = await encode({ sourceId: "south" });
			expect(north).toBe(`s1.${Buffer.from("north").toString("base64url")}`);
			expect(south).toBe(`s1.${Buffer.from("south").toString("base64url")}`);
			expect(north).not.toBe(south);
			expect(await encode({ sourceId: "north" })).toBe(north);
			const northConfig = await (await raw(`/source/config/${north}`))?.json();
			const southConfig = await (await raw(`/source/config/${south}`))?.json();
			expect(northConfig.title).toBe("Northern tiles");
			expect(northConfig.slippyExt.maxZoom).toBe(8);
			expect(southConfig.title).toBe("Southern tiles");
			expect(southConfig.slippyExt.maxZoom).toBe(12);
			const southTile = await raw(`/slippy/${south}/tiles2-metadata.json`);
			expect(await southTile?.json()).toMatchObject({ sourceId: south, maxZoom: 12 });
			expect((await raw("/source/encode", "PUT", { sourceId: "fossantir-grid" }))?.status).toBe(404);
			expect((await raw("/source/encode", "PUT", { sourceId: "bad/source" }))?.status).toBe(400);
			expect((await raw("/source/encode", "PUT", {}))?.status).toBe(400);
		},
	);
});
