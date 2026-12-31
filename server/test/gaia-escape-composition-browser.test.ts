import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("an input method Escape leaves drawing tools and drafts alone", async () => {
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
		await page.goto("http://localhost/workspace/gaiaHomeApp", { waitUntil: "domcontentloaded", timeout: 240000 });
		await page.locator(".gx-map-area").waitFor({ timeout: 240000 });
		const canvas = page.locator("canvas.maplibregl-canvas");
		const box = await canvas.boundingBox({ timeout: 240000 });
		if (!box) throw new Error("Map canvas is unavailable");

		const composingEscape = () => page.evaluate(() => {
			const event = new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, isComposing: true, bubbles: true, cancelable: true });
			document.body.dispatchEvent(event);
			return event.defaultPrevented;
		});
		const line = page.getByRole("button", { name: "Draw line", exact: true });
		await line.click();
		await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.3);
		await page.getByText("1 vertices", { exact: false }).waitFor({ timeout: 60000 });
		await page.locator("body").focus();
		expect(await composingEscape()).toBe(false);
		await page.waitForTimeout(500);
		expect(await page.getByText("1 vertices", { exact: false }).count()).toBe(1);
		expect(await line.getAttribute("class")).toContain("gx-active");
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => !document.body.textContent?.includes("vertices"), undefined, { timeout: 60000 });
		expect(await composingEscape()).toBe(false);
		await page.waitForTimeout(500);
		expect(await line.getAttribute("class")).toContain("gx-active");
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => !document.querySelector('[aria-label="Draw line"].gx-active'), undefined, { timeout: 60000 });
	} finally {
		await browser.close();
	}
}, 900000);
