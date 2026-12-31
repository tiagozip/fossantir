import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { expect as expectBrowser } from "../../scripts/playwright-expect";

const root = join(import.meta.dir, "../..");

test("legend reports partially unavailable layers while keeping available layers", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find(output => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Gaia bundle");
	const css = ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css"].map(path => readFileSync(join(root, path), "utf8")).join("\n");
	const browser = await chromium.launch();
	let extraAttempts = 0;
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("http://localhost/**", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } } });
			if (path === "/gotham/api/users/me") return route.fulfill({ json: { id: "u1", username: "analyst", displayName: "Analyst" } });
			if (path.endsWith("/prefs")) return route.fulfill({ json: { stars: [], favorites: [], muted: [], seen: {} } });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return route.fulfill({ json: { data: [
				{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: { location: { displayName: "Location", dataType: { type: "geopoint" } } } },
				{ apiName: "extra", displayName: "Extra", pluralDisplayName: "Extras", primaryKey: "id", properties: { location: { displayName: "Location", dataType: { type: "geopoint" } } } },
			] } });
			if (path === "/api/v2/ontologies/fossantir/objects/extra") {
				extraAttempts++;
				return extraAttempts === 1 ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { data: [] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.route("**/*", route => route.request().url().startsWith("http://localhost/") ? route.fallback() : route.abort());
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await expectBrowser(page.getByRole("alert")).toContainText("Extra could not be loaded.");
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		const legend = page.locator(".gx-legend");
		await expectBrowser(legend.getByText("Airports", { exact: true })).toBeVisible();
		await expectBrowser(legend.getByText("Extra is unavailable", { exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await page.getByRole("alert").getByRole("button", { name: "Retry" }).click();
		await expectBrowser(page.getByText("Connected", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Map legend", exact: true }).click();
		await expectBrowser(legend.getByText("Airports", { exact: true })).toBeVisible();
		await expectBrowser(legend.getByText("Extras", { exact: true })).toBeVisible();
		await expectBrowser(legend.getByText("Extra is unavailable", { exact: true })).not.toBeVisible();
		expect(extraAttempts).toBe(2);
	} finally {
		await browser.close();
	}
}, 240_000);
