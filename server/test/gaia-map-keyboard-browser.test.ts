import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("the focused map pans and zooms from the keyboard", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const canvas = page.locator("canvas.maplibregl-canvas");
		const scale = () => page.locator(".gx-scale").innerText();
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Map canvas is unavailable");
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		const readout = () => page.locator(".gx-status").innerText();
		await canvas.focus();
		const start = await scale();
		await page.keyboard.press("=");
		await page.waitForFunction((was) => document.querySelector(".gx-scale")?.textContent !== was, start);
		const zoomed = await scale();
		expect(zoomed).not.toBe(start);
		await page.keyboard.press("-");
		await page.waitForFunction((was) => document.querySelector(".gx-scale")?.textContent !== was, zoomed);

		const before = await readout();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2 + 1);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.waitForFunction((was) => document.querySelector(".gx-status")?.textContent !== was, before);
		expect(await readout()).not.toBe(before);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
