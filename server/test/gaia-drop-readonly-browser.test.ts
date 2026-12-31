import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("a public read-only map ignores dropped object links and the save shortcut", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find(output => output.path.endsWith(".js"));
	const style = build.outputs.find(output => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing build outputs");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", error => errors.push(error.message));
		const shape = { __apiName: "regions", __primaryKey: "r1", name: "Western region", boundary: { type: "Polygon", coordinates: [[[-101, 39], [-97, 39], [-99, 43], [-101, 39]]] } };
		await page.route("**/*", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" data-public-token="tok"></div><script src="/app.js"></script></body></html>' });
			if (path === "/s/tok/data") return route.fulfill({ json: { version: 1, token: "tok", kind: "map", app: "gaia", param: "map", title: "Shared map", label: "Map", publishedAt: "2026-01-01T00:00:00Z", item: { id: "m1", title: "Shared map", content: {} }, ontology: { types: [{ apiName: "regions", displayName: "Region", primaryKey: "id", titleProperty: "name", properties: { boundary: { dataType: { type: "geoshape" } } } }], objects: [{ ...shape, __primaryKey: "r2", name: "Shared region" }] } } });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await script.text() });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: await style.text() });
			if (path.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: await Bun.file(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs")).text() });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "regions", displayName: "Region", primaryKey: "id", titleProperty: "name", properties: { boundary: { dataType: { type: "geoshape" } } } }] } });
			if (path.endsWith("/objects/regions/r1")) return route.fulfill({ json: shape });
			if (path.endsWith("/objects/regions/r2")) return route.fulfill({ json: { __apiName: "regions", __primaryKey: "r2", name: "Unplaced region" } });
			if (path.endsWith("/objects/regions")) return route.fulfill({ json: { data: [] } });
			if (new URL(route.request().url()).origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp", { waitUntil: "domcontentloaded", timeout: 120000 });
		await page.locator(".gx-map-area").waitFor({ timeout: 240000 });
		const prevented = await page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", new URL("/workspace/dossier?object=regions/r1", location.origin).href);
			const area = document.querySelector(".gx-map-area") as HTMLElement;
			const over = new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true });
			area.dispatchEvent(over);
			area.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
			return over.defaultPrevented;
		});
		expect(prevented).toBe(false);
		expect(await page.getByRole("button", { name: "Add layer", exact: true }).count()).toBe(0);
		expect(await page.getByText("Add a custom source…", { exact: true }).count()).toBe(0);
		await page.waitForTimeout(1500);
		expect(await page.getByRole("complementary", { name: "Selection", exact: true }).count()).toBe(0);
		expect(await page.getByText("Western region").count()).toBe(0);
		const layerActions = page.getByRole("button", { name: "More actions for Region", exact: true });
		await layerActions.press("Enter");
		const menu = page.getByRole("menu", { name: "Layer actions", exact: true });
		await menu.waitFor();
		expect(await menu.getByRole("menuitem", { name: "Center map on layer", exact: true }).count()).toBe(1);
		expect(await menu.getByRole("menuitem", { name: "Show this layer only", exact: true }).count()).toBe(1);
		for (const name of ["Rename", "Add description", "Lock layer"]) {
			expect(await menu.getByRole("menuitem", { name, exact: true }).count()).toBe(0);
		}
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		const writes: string[] = [];
		page.on("request", (request) => { if (request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`); });
		const saveEvent = await page.evaluate(() => {
			const event = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
			document.body.dispatchEvent(event);
			return event.defaultPrevented;
		});
		expect(saveEvent).toBe(false);
		await page.waitForTimeout(1500);
		expect(writes).toEqual([]);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 600000);
