import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("a live layer row zooms the map to the extent of its features", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		const source = { id: "fleet", name: "Fleet", kind: "geojson", refreshSeconds: 600, color: "#4C90F0", icon: "truck", builtin: false };
		await page.route("**/*", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (url.pathname.endsWith("maplibre-worker.js")) return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(root, "node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"), "utf8") });
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname === "/gotham/api/live/sources") return route.fulfill({ json: { data: [source] } });
			if (url.pathname === "/gotham/api/live/sources/fleet/data") {
				return route.fulfill({
					json: {
						id: "fleet",
						kind: "geojson",
						fetchedAt: "2026-01-01T00:00:00Z",
						features: [
							{ id: "a", name: "Truck A", source: "fleet", geometry: { type: "Point", coordinates: [-100, 40] } },
							{ id: "b", name: "Truck B", source: "fleet", geometry: { type: "Point", coordinates: [-98, 41] } },
						],
					},
				});
			}
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?source=fleet");
		await page.locator(".gx-map-area").waitFor();
		const row = page.getByRole("button", { name: "Zoom to Fleet", exact: true });
		await row.waitFor();
		expect(await row.innerText()).toContain("Fleet (2)");
		const bounds = await row.boundingBox();
		if (!bounds) throw new Error("Live row has no bounds");
		expect(bounds.height).toBeLessThanOrEqual(28);
		const scale = () => page.locator(".gx-scale").innerText();
		const before = await scale();
		await page.getByRole("button", { name: "Zoom to all layers", exact: true }).click();
		await page.waitForFunction((was) => document.querySelector(".gx-scale")?.textContent !== was, before, { timeout: 30_000 });
		await page.waitForFunction(() => document.querySelector(".gx-scale")?.textContent === "20km", undefined, { timeout: 30_000 });
		const fitted = await scale();
		await page.getByRole("button", { name: "Zoom out", exact: true }).click();
		await page.waitForFunction((was) => document.querySelector(".gx-scale")?.textContent !== was, fitted, { timeout: 30_000 });
		await row.click();
		await page.waitForFunction((label) => document.querySelector(".gx-scale")?.textContent === label, fitted, { timeout: 30_000 });
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
