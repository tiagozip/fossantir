import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps filtered-empty recovery inside compact graph frames", async () => {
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
		await page.locator(".gg-strip").getByRole("button", { name: "Layers", exact: true }).click();
		await page.locator(".gg-panel label.bp6-switch").filter({ hasText: "City" }).click();
		const recovery = page.locator(".gg-empty-action").getByRole("button", { name: "Clear filters", exact: true });
		await recovery.waitFor();
		for (const [width, height] of [[400, 240], [400, 200], [320, 200], [640, 240], [1157, 648]]) {
			await page.setViewportSize({ width, height });
			const result = await recovery.evaluate((button) => {
				const bounds = button.getBoundingClientRect();
				const stage = button.closest(".gg-stage")?.getBoundingClientRect();
				const target = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
				return {
					inStage: !!stage && bounds.left >= stage.left && bounds.right <= stage.right && bounds.top >= stage.top && bounds.bottom <= stage.bottom,
					clickable: button.contains(target),
					blocker: button.contains(target) ? "" : `${target?.tagName}.${(target as HTMLElement | null)?.className ?? ""}`,
					bounds: [bounds.x, bounds.y, bounds.width, bounds.height],
				};
			});
			expect(result).toMatchObject({ inStage: true, clickable: true });
		}
		await page.setViewportSize({ width: 400, height: 200 });
		await recovery.click();
		expect(await page.locator('[data-node="City:1"]').count()).toBe(1);
	} finally {
		await browser.close();
	}
});
