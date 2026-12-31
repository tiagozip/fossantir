import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("search results keep their selection while Escape belongs to composition or a child", async () => {
	const build = await Bun.build({
		entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "omit-map", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
			builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/*", async route => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: { boundary: { dataType: { type: "geoshape" } } } }] } });
			if (path.endsWith("/objects/airports")) return route.fulfill({ json: { data: [{ __apiName: "airports", __primaryKey: "AMS", name: "Amsterdam", lat: 50, lon: 5, date: "2025-01-12T23:30:00-05:00" }, { __apiName: "airports", __primaryKey: "RTM", name: "Rotterdam", boundary: { type: "Polygon", coordinates: [[[4.5, 49.5], [5.5, 49.5], [5.5, 50.5], [4.5, 50.5], [4.5, 49.5]]] }, date: "2025-01-13T12:00:00Z" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp?new=1", { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Show Airport", exact: true }).waitFor();
		await page.getByRole("tab", { name: "Data sources", exact: true }).click();
		await page.getByRole("button", { name: "Search for objects in Airport", exact: true }).click();
		await page.getByLabel("Start date", { exact: true }).fill("2025-01-12");
		await page.getByLabel("End date", { exact: true }).fill("2025-01-12");
		expect(await page.locator(".gx-geo-search-count").innerText()).toBe("0 results");
		await page.getByLabel("Start date", { exact: true }).fill("2025-01-13");
		await page.getByLabel("End date", { exact: true }).fill("2025-01-13");
		await page.getByRole("checkbox", { name: "Within a radius", exact: true }).click();
		expect(await page.locator(".gx-geo-search-count").innerText()).toBe("2 results");
		await page.getByRole("button", { name: "Search", exact: true }).click();
		const results = page.getByRole("complementary", { name: "Search Results", exact: true });
		await results.waitFor();
		expect(await results.getByRole("checkbox", { name: "Select Rotterdam", exact: true }).count()).toBe(1);
		const selected = results.getByRole("checkbox", { name: "Select Amsterdam", exact: true });
		await selected.check();
		for (const options of [{ isComposing: true }, { keyCode: 229 }, { childHandled: true }]) {
			const prevented = await selected.evaluate((element, value) => {
				const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...value });
				if ("childHandled" in value) event.preventDefault();
				element.dispatchEvent(event);
				return event.defaultPrevented;
			}, options);
			expect(prevented).toBe("childHandled" in options);
			expect(await results.count()).toBe(1);
			expect(await selected.isChecked()).toBe(true);
		}
		await selected.press("Escape");
		await results.waitFor({ state: "detached" });
		expect(await results.count()).toBe(0);
	} finally { await browser.close(); }
}, 600_000);
