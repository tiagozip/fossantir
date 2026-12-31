import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("legend rows toggle layer visibility in step with the layer tree", async () => {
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
			if (url.pathname.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 50, lon: 5 }] } });
			if (url.origin !== "http://localhost") return route.abort();
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.locator(".gx-map-area").waitFor();
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		await page.locator(".gx-marker").first().waitFor();
		const markers = () => page.locator(".gx-marker").count();
		expect(await markers()).toBeGreaterThan(0);

		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		const row = page.locator(".gx-legend").getByRole("button", { name: "Hide Airports", exact: true });
		const bounds = await row.boundingBox();
		if (!bounds) throw new Error("Legend row has no bounds");
		expect(Math.round(bounds.height)).toBe(26);
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		await row.click();
		const hidden = page.locator(".gx-legend").getByRole("button", { name: "Show Airports", exact: true });
		await hidden.waitFor();
		expect(await hidden.getAttribute("aria-pressed")).toBe("false");
		expect(await hidden.getAttribute("class")).toContain("gx-off");
		expect(await markers()).toBe(0);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Show Airport", exact: true }).waitFor();

		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		await page.locator(".gx-marker").first().waitFor();
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		const restored = page.locator(".gx-legend").getByRole("button", { name: "Hide Airports", exact: true });
		await restored.focus();
		await page.keyboard.press("Enter");
		await page.locator(".gx-legend").getByRole("button", { name: "Show Airports", exact: true }).waitFor();
		expect(await markers()).toBe(0);
		await page.keyboard.press("Escape");
		await page.locator(".gx-legend").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "More actions for Airports", exact: true }).click();
		await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
		const name = page.getByRole("textbox", { name: "Layer name for Airport", exact: true });
		await name.fill("Civil aviation");
		await name.press("Enter");
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		const renamed = page.locator(".gx-legend").getByRole("button", { name: "Show Civil aviation", exact: true });
		await renamed.waitFor();
		expect(await renamed.innerText()).toBe("Civil aviation");
		await renamed.click();
		await page.locator(".gx-legend").getByRole("button", { name: "Hide Civil aviation", exact: true }).waitFor();
		expect(await markers()).toBeGreaterThan(0);
		await page.keyboard.press("Escape");
		await page.locator(".gx-legend").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "More actions for Civil aviation", exact: true }).click();
		await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
		const longName = "Civil aviation ".repeat(13).trim();
		await name.fill(longName);
		await name.press("Enter");
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		const longRow = page.locator(".gx-legend").getByRole("button", { name: `Hide ${longName}`, exact: true });
		await longRow.waitFor();
		expect(await longRow.evaluate(element => {
			const menu = element.closest(".gx-legend");
			if (!menu) return false;
			const bounds = menu.getBoundingClientRect();
			return bounds.left >= 0 && bounds.right <= innerWidth && menu.scrollWidth <= menu.clientWidth;
		})).toBe(true);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
