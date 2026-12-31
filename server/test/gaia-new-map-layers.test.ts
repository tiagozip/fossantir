import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("a new map lists every layer hidden and showing one draws its markers", async () => {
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
			if (url.pathname === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "globe", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (url.pathname.endsWith("/objectTypes"))
				return route.fulfill({
					json: {
						data: [
							{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} },
							{ apiName: "ports", displayName: "Port", pluralDisplayName: "Ports", primaryKey: "code", titleProperty: "name", properties: {} },
						],
					},
				});
			if (url.pathname.endsWith("/objects/airports"))
				return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 52.3, lon: 4.76 }, { __apiName: "airports", __primaryKey: "CDG", name: "Paris", lat: 49, lon: 2.55 }] } });
			if (url.pathname.endsWith("/objects/ports")) return route.fulfill({ json: { data: [{ __apiName: "ports", __primaryKey: "RTM", name: "Rotterdam", lat: 51.9, lon: 4.4 }] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?mode=globe");
		await page.getByRole("button", { name: "Show Airport", exact: true }).waitFor();
		await page.getByRole("button", { name: "Show Port", exact: true }).waitFor();
		expect(await page.locator(".gx-tree-status[aria-label^='Hide ']").count()).toBe(0);
		expect(await page.locator(".gx-marker").count()).toBe(0);
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		await page.getByRole("button", { name: "Hide Airport", exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelectorAll(".gx-marker").length === 2);
		expect(await page.getByRole("button", { name: "Show Port", exact: true }).count()).toBe(1);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
