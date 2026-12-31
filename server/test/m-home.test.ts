import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mBundleAliases, mChunkHashes, mCssChunkHashes } from "../lib/m-chunks";
import compass from "../services/compass";
import workshop from "../services/workshop";

const root = join(import.meta.dir, "..", "..");

const call = async (
	service: { handle: (ctx: never) => Promise<Response | undefined> },
	path: string,
	method: string,
	body?: unknown,
) => {
	const url = new URL(path, "http://localhost");
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	} as never);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("the m home search lists workshop modules and nothing else", async () => {
	const created = await call(workshop, "/carbon-server/api/modules/v2", "POST", {
		defaultName: "m home test module",
	});
	expect(created.status).toBe(200);
	const { module } = (await created.json()) as { module: { rid: string } };
	const response = await call(
		compass,
		"/compass/api/search?limit=200",
		"POST",
		{
			filter: {
				and: [
					{ type: "workshop.main.module" },
					{ trashStatus: "NOT_TRASHED" },
				],
			},
		},
	);
	expect(response.status).toBe(200);
	const hits = (await response.json()) as Array<{
		result: { rid: string; name: string };
	}>;
	expect(hits.map((hit) => hit.result.rid)).toContain(module.rid);
	expect(
		hits.every((hit) => hit.result.rid.startsWith("ri.workshop.main.module.")),
	).toBe(true);
	expect(hits.find((hit) => hit.result.rid === module.rid)?.result.name).toBe(
		"m home test module",
	);
});

test("m replaces the missing list chunks and leaves the shipped home page intact", () => {
	const aliases = mBundleAliases();
	for (const [chunk, hash] of Object.entries(mCssChunkHashes)) {
		expect(aliases[`${hash}.css`].from).toBe(`../../patches/m/${chunk}.css`);
		expect(existsSync(join(root, "patches", "m", `${chunk}.css`))).toBe(true);
	}
	for (const [chunk, hash] of Object.entries(mChunkHashes)) {
		expect(aliases[`${hash}.js`].from).toBe(`../../patches/m/${chunk}.js`);
		const source = readFileSync(join(root, "patches", "m", `${chunk}.js`), "utf8");
		const pushed: [string[], Record<string, (module: unknown, exports: object, require: object) => void>][] = [];
		new Function("self", source)({
			foundryMobileAppJsonpFunction: {
				push: (entry: (typeof pushed)[number]) => pushed.push(entry),
			},
		});
		const [[chunks, modules]] = pushed;
		expect(chunks).toEqual([chunk]);
		const exports = {};
		const require = Object.assign(() => ({}), {
			r: () => {},
			d: (target: object, getters: Record<string, () => unknown>) => {
				for (const [name, get] of Object.entries(getters))
					Object.defineProperty(target, name, { get });
			},
		});
		modules["382451"]({}, exports, require);
		expect(exports).toHaveProperty("ResourcesList", expect.any(Function));
	}
	const runtime = join(
		root,
		"bundles",
		"frontend",
		"b6193f4731200f3808f2139ec4be5a64377e70875a569db2d2343218b4768b28.js",
	);
	if (existsSync(runtime)) {
		const text = readFileSync(runtime, "utf8");
		for (const [chunk, hash] of Object.entries({
			...mChunkHashes,
			...mCssChunkHashes,
		})) {
			expect(text).toContain(`${chunk}:"${hash}"`);
		}
		const [, homeHash] = text.match(/40137:"([a-f0-9]{64})"/) ?? [];
		expect(homeHash).toBeDefined();
		expect(aliases[`${homeHash}.js`]).toBeUndefined();
		const home = join(root, "bundles", "frontend", `${homeHash}.js`);
		if (existsSync(home)) {
			const loader = readFileSync(home, "utf8");
			expect(loader).toContain('.e("45126")');
			expect(loader).toContain('.e("73421")');
			expect(loader).toMatch(/\.bind\(\w+,382451\).*?\.ResourcesList/);
		}
	}
});
