import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("a shape handoff selects and fits geometry without latitude fields", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	const style = await build.outputs.find(output => output.path.endsWith(".css"))?.text();
	if (!script || !style) throw new Error("Missing build outputs");
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		const errors: string[] = [];
		page.on("pageerror", error => errors.push(error.message));
		const shape = { __apiName: "regions", __primaryKey: "r1", name: "Western region", boundary: { type: "Polygon", coordinates: [[[-101, 39], [-97, 39], [-99, 43], [-101, 39]]] } };
		await page.addInitScript(() => {
			if (location.search) localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "regions", pk: "r1" }]));
		});
		await page.route("**/*", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: style });
			if (path.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: await Bun.file(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs")).text() });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "regions", displayName: "Region", primaryKey: "id", titleProperty: "name", properties: { boundary: { dataType: { type: "geoshape" } } } }] } });
			if (path.endsWith("/objects/regions/r1")) return route.fulfill({ json: shape });
			if (path.endsWith("/objects/regions")) return route.fulfill({ json: { data: [] } });
			if (new URL(route.request().url()).origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		expect(errors).toEqual([]);
		const selection = page.getByRole("complementary", { name: "Selection", exact: true });
		await page.locator("canvas.maplibregl-canvas").waitFor();
		expect(await selection.count()).toBe(0);
		const sender = await context.newPage();
		await sender.route("**/sender", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Sender</title>" }));
		await sender.goto("http://localhost/sender");
		await sender.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "regions", pk: "r1" }])));
		await page.bringToFront();
		await selection.waitFor({ timeout: 60_000 });
		expect(await selection.innerText()).toContain("Western region");
		await page.waitForFunction(() => {
			const shape = document.querySelector('.gx-map-overlay path[fill-rule="evenodd"]')?.getBoundingClientRect();
			const map = document.querySelector("canvas.maplibregl-canvas")?.getBoundingClientRect();
			return shape && map && shape.width > 20 && shape.left >= map.left && shape.right <= map.right && shape.top >= map.top && shape.bottom <= map.bottom;
		}, undefined, { timeout: 60_000 });
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
		await page.goto("http://localhost/workspace/gaiaHomeApp?object=regions/r1");
		await selection.waitFor({ timeout: 60_000 }).catch(async error => { throw new Error(`Direct-link page: ${(await page.locator("body").innerText()).slice(0, 1500)}; errors: ${errors.join("; ")}`, { cause: error }); });
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBe(JSON.stringify([{ type: "regions", pk: "r1" }]));
	} finally {
		await browser.close();
	}
}, 240_000);
