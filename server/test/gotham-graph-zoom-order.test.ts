import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("uses the native zoom stack order for keyboard navigation and camera actions", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8904/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", titleProperty: "name", properties: {} }] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", name: "City one" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8904/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("City");
		await page.locator(".gg-import-results button").first().click();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="City:1"]').waitFor();
		const camera = page.locator(".gg-canvas > g").first();
		const scale = async () => Number((await camera.getAttribute("transform"))?.match(/scale\(([^)]+)\)/)?.[1]);
		const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
		const fit = page.getByRole("button", { name: "Fit", exact: true });
		const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
		const initial = await scale();
		await zoomIn.focus();
		await page.keyboard.press("Enter");
		expect(await scale()).toBeCloseTo(initial * 1.2);
		await page.keyboard.press("Tab");
		expect(await fit.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		const fitted = await scale();
		expect(Number.isFinite(fitted)).toBe(true);
		const node = await page.locator('[data-node="City:1"] .gg-tile').boundingBox();
		const stage = await page.locator(".gg-stage").boundingBox();
		if (!node || !stage) throw new Error("Missing fitted graph");
		expect(node.x).toBeGreaterThanOrEqual(stage.x);
		expect(node.x + node.width).toBeLessThanOrEqual(stage.x + stage.width);
		expect(node.y).toBeGreaterThanOrEqual(stage.y);
		expect(node.y + node.height).toBeLessThanOrEqual(stage.y + stage.height);
		await page.keyboard.press("Tab");
		expect(await zoomOut.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		expect(await scale()).toBeCloseTo(fitted / 1.2);
		await page.keyboard.press("Shift+Tab");
		expect(await fit.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
});
