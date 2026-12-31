import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Selection links and Object list contain long labels without clipping icons", async () => {
	const build = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const script = build.outputs.find((output) => output.path.endsWith(".js"));
	const styles = build.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !styles) throw new Error("Missing Gaia bundle");
	const js = await script.text();
	const fontStyle = (await Bun.file(join(root, "server/services/gotham.ts")).text()).match(/<style>(@font-face[^<]+)<\/style>/)?.[1];
	if (!fontStyle) throw new Error("Gotham shell font definitions were not found");
	const css = `${fontStyle}\n${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await styles.text()}`;
	const fullLabel = "A long linked flight name ".repeat(30).trim();
	const fullObjectLabel = "A long map object name ".repeat(30).trim();
	const fullLinkName = "LinkedObjectGroup".repeat(50);
	const object = { __apiName: "airports", __primaryKey: "OSL", code: "OSL", name: fullObjectLabel, lat: 60.1976, lon: 11.1004 };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("**/*", (route) => {
			const url = new URL(route.request().url());
			if (url.origin !== "http://localhost") return route.abort();
			const path = url.pathname;
			if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: js });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (/^\/assets\/content-addressable-storage\/frontend\/[a-f0-9]{64}\.woff2$/.test(path)) return route.fulfill({ path: join(root, "bundles/frontend", path.split("/").at(-1) ?? ""), contentType: "font/woff2" });
			if (path === "/gotham/api/settings") return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: "map", gaiaBasemap: "dark", workbenchStages: [] } } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "code", titleProperty: "name", properties: {} }] } });
			if (path.endsWith("/objects/airports")) return route.fulfill({ json: { data: [object] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "departing_flights", displayName: fullLinkName, objectTypeApiName: "flights", cardinality: "MANY" }] } });
			if (path.endsWith("/links/departing_flights")) return route.fulfill({ json: { data: [{ __apiName: "flights", __primaryKey: "F1", name: fullLabel }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/gaiaHomeApp");
		await page.getByRole("button", { name: "Expand Airport", exact: true }).click();
		await page.locator(".gx-tree-child").first().click();
		const selection = page.getByRole("complementary", { name: "Selection", exact: true });
		await selection.getByRole("button", { name: "Links", exact: true }).click();
		const row = selection.getByRole("button", { name: fullLabel, exact: true });
		await row.waitFor();
		expect(await page.evaluate(async () => {
			const faces = await document.fonts.load("400 13px source-sans-pro");
			await document.fonts.ready;
			return faces.some((face) => face.status === "loaded");
		})).toBe(true);
		expect(await row.getAttribute("title")).toBe(fullLabel);
		const label = row.locator(".gx-oe-ellipsis");
		expect(await label.count()).toBe(1);
		expect(await label.evaluate((element) => ({ clipped: element.scrollWidth > element.clientWidth, overflow: getComputedStyle(element).textOverflow }))).toEqual({ clipped: true, overflow: "ellipsis" });
		const bounds = await row.evaluate((element) => { const row = element.getBoundingClientRect(); const icon = element.querySelector("svg")?.getBoundingClientRect(); return { rowLeft: row.left, rowRight: row.right, iconLeft: icon?.left, iconRight: icon?.right, iconWidth: icon?.width, width: element.clientWidth, scroll: element.scrollWidth }; });
		expect(bounds.iconWidth).toBe(16);
		expect(bounds.iconLeft).toBeGreaterThanOrEqual(bounds.rowLeft);
		expect(bounds.iconRight).toBeLessThan(bounds.rowRight);
		expect(bounds.scroll).toBeLessThanOrEqual(bounds.width);
		const caption = selection.locator(".gx-sel-caption");
		const captionBounds = await caption.evaluate((element) => { const parent = element.parentElement; return { clipped: element.scrollWidth > element.clientWidth, overflow: getComputedStyle(element).textOverflow, parentWidth: parent?.clientWidth, parentScroll: parent?.scrollWidth }; });
		expect(captionBounds.clipped).toBe(true);
		expect(captionBounds.overflow).toBe("ellipsis");
		expect(captionBounds.parentScroll).toBe(captionBounds.parentWidth);
		expect(await caption.getAttribute("title")).toBe(`${fullLinkName} · 1`);
		await selection.getByRole("button", { name: "Close selection" }).click();
		await page.getByRole("button", { name: "Show Airport", exact: true }).click();
		await page.getByRole("navigation", { name: "Map panels" }).getByRole("button", { name: "Object list", exact: true }).click();
		const objectRow = page.getByRole("complementary", { name: "Object list", exact: true }).getByRole("button", { name: fullObjectLabel, exact: true });
		expect(await objectRow.getAttribute("title")).toBe(fullObjectLabel);
		expect(await objectRow.locator(".gx-oe-ellipsis").evaluate((element) => ({ clipped: element.scrollWidth > element.clientWidth, overflow: getComputedStyle(element).textOverflow }))).toEqual({ clipped: true, overflow: "ellipsis" });
		const objectBounds = await objectRow.evaluate((element) => { const row = element.getBoundingClientRect(); const icon = element.querySelector("svg")?.getBoundingClientRect(); return { rowLeft: row.left, rowRight: row.right, iconLeft: icon?.left, iconRight: icon?.right, width: element.clientWidth, scroll: element.scrollWidth }; });
		expect(objectBounds.iconLeft).toBeGreaterThanOrEqual(objectBounds.rowLeft);
		expect(objectBounds.iconRight).toBeLessThan(objectBounds.rowRight);
		expect(objectBounds.scroll).toBeLessThanOrEqual(objectBounds.width);
	} finally {
		await browser.close();
	}
});