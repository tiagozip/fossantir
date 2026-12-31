import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("dropping an object link on the map selects it, fits it and reports objects without a location", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find(output => output.path.endsWith(".js"));
	const style = build.outputs.find(output => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing build outputs");
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await context.newPage();
		const errors: string[] = [];
		page.on("pageerror", error => errors.push(error.message));
		const shape = { __apiName: "regions", __primaryKey: "r1", name: "Western region", boundary: { type: "Polygon", coordinates: [[[-101, 39], [-97, 39], [-99, 43], [-101, 39]]] } };
		await page.route("**/*", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: await script.text() });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: await style.text() });
			if (path.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: await Bun.file(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs")).text() });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "regions", displayName: "Region", primaryKey: "id", titleProperty: "name", properties: { boundary: { dataType: { type: "geoshape" } } } }] } });
			if (path.endsWith("/objects/regions/r1")) return route.fulfill({ json: shape });
			if (path.endsWith("/objects/regions/r3")) return route.fulfill({ json: { __apiName: "regions", __primaryKey: "r3", name: "Eastern region", boundary: { type: "Polygon", coordinates: [[[10, 45], [14, 45], [12, 49], [10, 45]]] } } });
			if (path.endsWith("/objects/regions/r2")) return route.fulfill({ json: { __apiName: "regions", __primaryKey: "r2", name: "Unplaced region" } });
			if (path.endsWith("/objects/regions")) return route.fulfill({ json: { data: [] } });
			if (new URL(route.request().url()).origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp", { waitUntil: "domcontentloaded", timeout: 90000 });
		await page.locator(".gx-map-area").waitFor({ timeout: 60000 });
		await page.getByText("Region", { exact: false }).first().waitFor({ timeout: 60000 });
		const drop = (object: string, extra = "") => page.evaluate(([object, extra]) => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", new URL(`/workspace/dossier?object=${object}${extra}`, location.origin).href);
			const area = document.querySelector(".gx-map-area") as HTMLElement;
			const over = new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true });
			area.dispatchEvent(over);
			area.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
			return over.defaultPrevented;
		}, [object, extra] as const);
		const selection = page.getByRole("complementary", { name: "Selection", exact: true });
		expect(await page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.setData("text/plain", "hello");
			const over = new DragEvent("dragover", { dataTransfer: transfer, bubbles: true, cancelable: true });
			document.querySelector(".gx-map-area")?.dispatchEvent(over);
			return over.defaultPrevented;
		})).toBe(false);
		expect(await page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", "https://example.invalid/not-a-map-object");
			const event = new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true });
			document.querySelector(".gx-map-area")?.dispatchEvent(event);
			return event.defaultPrevented;
		})).toBe(true);
		expect(await selection.count()).toBe(0);
		expect(await drop("regions/r2")).toBe(true);
		await page.getByText("That object has no location to show on the map.").waitFor({ timeout: 30000 });
		expect(await selection.count()).toBe(0);
		expect(await drop("regions/r1")).toBe(true);
		await selection.waitFor({ timeout: 30000 });
		expect(await selection.innerText()).toContain("Western region");
		await page.waitForFunction(() => {
			const shape = document.querySelector('.gx-map-overlay path[fill-rule="evenodd"]')?.getBoundingClientRect();
			const map = document.querySelector("canvas.maplibregl-canvas")?.getBoundingClientRect();
			return shape && map && shape.width > 20 && shape.left >= map.left && shape.right <= map.right && shape.top >= map.top && shape.bottom <= map.bottom;
		}, undefined, { timeout: 30000 });
		expect(await drop("regions/r1")).toBe(true);
		await page.getByText("That object is already on the map.").waitFor({ timeout: 30000 });
		await page.evaluate(() => {
			const transfer = new DataTransfer();
			transfer.setData("text/uri-list", ["r1", "r3", "r1"].map((key) => new URL(`/workspace/dossier?object=regions/${key}`, location.origin).href).join("\r\n"));
			const area = document.querySelector(".gx-map-area") as HTMLElement;
			area.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
		});
		await page.waitForFunction(() => {
			const map = document.querySelector("canvas.maplibregl-canvas")?.getBoundingClientRect();
			const shapes = [...document.querySelectorAll('.gx-map-overlay path[fill-rule="evenodd"]')].map((node) => node.getBoundingClientRect());
			return !!map && shapes.length >= 2 && shapes.every((box) => box.left >= map.left && box.right <= map.right && box.top >= map.top && box.bottom <= map.bottom);
		}, undefined, { timeout: 120000 });
		await page.getByRole("button", { name: /^Expand Dropped Object Layer / }).click();
		const row = page.getByRole("button", { name: "Western region", exact: true });
		expect(await row.count()).toBe(1);
		expect(await row.evaluate(node => node.classList.contains("gx-current"))).toBe(true);
		expect(await row.getAttribute("draggable")).toBe("true");
		const payload = await row.evaluate(node => {
			const transfer = new DataTransfer();
			node.dispatchEvent(new DragEvent("dragstart", { dataTransfer: transfer, bubbles: true }));
			return { link: transfer.getData("text/uri-list"), title: transfer.getData("text/plain") };
		});
		expect(payload.title).toBe("Western region");
		expect(new URL(payload.link).searchParams.get("object")).toBe("regions/r1");
		await page.evaluate(() => {
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "regions", pk: "r3" }]));
			history.pushState(null, "", "/workspace/gaiaHomeApp");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await selection.getByText("Eastern region", { exact: true }).first().waitFor({ timeout: 120_000 });
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
		expect(await drop("regions/r1")).toBe(true);
		await selection.getByText("Western region", { exact: true }).first().waitFor({ timeout: 120_000 });
		const sender = await context.newPage();
		await sender.route("**/sender", route => route.fulfill({ contentType: "text/html", body: "sender" }));
		await sender.goto("http://localhost/sender");
		await sender.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "regions", pk: "r3" }])));
		await selection.getByText("Eastern region", { exact: true }).first().waitFor({ timeout: 120_000 });
		expect(await sender.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 900_000);
