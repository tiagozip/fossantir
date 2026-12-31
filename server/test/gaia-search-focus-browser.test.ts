import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("slash focuses the left search and Escape clears then leaves it", async () => {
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
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} }] } });
			if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 52, lon: 4 }] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		const active = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? "");
		const search = page.getByRole("textbox", { name: "Search this map" });

		await page.keyboard.press("/");
		expect(await active()).toBe("Search this map");
		expect(await search.inputValue()).toBe("");

		await search.fill("Amsterdam");
		await page.getByRole("button", { name: "Amsterdam", exact: true }).waitFor();
		expect(await search.evaluate(input => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })))).toBe(true);
		expect(await search.inputValue()).toBe("Amsterdam");
		expect(await active()).toBe("Search this map");
		await page.keyboard.press("Escape");
		expect(await search.inputValue()).toBe("");
		expect(await active()).toBe("Search this map");
		await page.keyboard.press("Escape");
		expect(await active()).not.toBe("Search this map");

		await page.getByRole("button", { name: "Draw point", exact: true }).click();
		await page.keyboard.press("/");
		expect(await active()).toBe("Search this map");
		await search.fill("ams/terdam");
		expect(await search.inputValue()).toBe("ams/terdam");
		await page.keyboard.press("Escape");
		expect(await search.inputValue()).toBe("");
		expect(await page.locator("canvas.maplibregl-canvas").evaluate((element) => element.style.cursor)).toBe("crosshair");

		await page.getByRole("tab", { name: "Data sources" }).click();
		await page.keyboard.press("/");
		expect(await active()).toBe("Search object types");
		await page.getByRole("textbox", { name: "Search object types" }).fill("air");
		await page.keyboard.press("Escape");
		expect(await page.getByRole("textbox", { name: "Search object types" }).inputValue()).toBe("");
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
