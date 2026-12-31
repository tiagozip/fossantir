import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("timeline click filters one day and shift-click extends the range", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = `${readFileSync(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css"), "utf8")}\n${readFileSync(join(root, "web/gotham/gotham.css"), "utf8")}\n${await build.outputs.find((output) => output.path.endsWith(".css"))!.text()}`;
	const flights = [
		{ __apiName: "flights", __primaryKey: "F1", name: "Flight one", date: "2026-03-01", lat: 50, lon: 5 },
		{ __apiName: "flights", __primaryKey: "F2", name: "Flight two", date: "2026-03-02", lat: 50, lon: 5 },
		{ __apiName: "flights", __primaryKey: "F3", name: "Flight three", date: "2026-03-04", lat: 50, lon: 5 },
	];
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
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "flights", displayName: "Flight", pluralDisplayName: "Flights", primaryKey: "id", titleProperty: "name", properties: {} }] } });
			if (url.pathname.endsWith("/objects/flights")) return route.fulfill({ json: { data: flights } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		await page.locator(".gx-status").getByRole("button", { name: "Timeline", exact: true }).click();
		const timeline = page.locator(".gx-timeline");
		await timeline.getByRole("button", { name: "1 objects from 2026-03-01 to 2026-03-01" }).waitFor();
		const layerCount = () => page.locator(".gx-tree-label").filter({ hasText: "Flights" }).innerText();
		expect(await layerCount()).toContain("(3)");
		await timeline.getByRole("button", { name: "1 objects from 2026-03-02 to 2026-03-02" }).click();
		await timeline.getByText("2026-03-02 to 2026-03-02").waitFor();
		expect(await layerCount()).toContain("(1)");
		await timeline.getByRole("button", { name: "1 objects from 2026-03-04 to 2026-03-04" }).click({ modifiers: ["Shift"] });
		await timeline.getByText("2026-03-02 to 2026-03-04").waitFor();
		expect(await layerCount()).toContain("(2)");
		expect(await timeline.locator(".gx-hbar.gx-dim").count()).toBe(1);
		await timeline.getByRole("button", { name: "1 objects from 2026-03-01 to 2026-03-01" }).click();
		await timeline.getByText("2026-03-01 to 2026-03-01").waitFor();
		expect(await layerCount()).toContain("(1)");
		await timeline.getByRole("button", { name: "Clear filter" }).focus();
		await page.keyboard.press("Enter");
		expect(await layerCount()).toContain("(3)");
		expect(await timeline.getByRole("button", { name: "Clear filter" }).count()).toBe(0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Close timeline", undefined, { timeout: 3000 });
		await page.keyboard.press("Enter");
		expect(await timeline.count()).toBe(0);
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Timeline", undefined, { timeout: 3000 });
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
