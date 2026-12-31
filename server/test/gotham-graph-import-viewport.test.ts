import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("the import picker keeps Import on screen at short viewport heights", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const type = { apiName: "City", displayName: "City", primaryKey: "id", properties: {} };
		const objects = Array.from({ length: 12 }, (_, i) => ({ __apiName: "City", __primaryKey: `c${i}`, __title: `Boston ${i}`, ...(i ? { name: `Boston ${i}` } : {}) }));
		for (const [width, height] of [[320, 200], [400, 180], [640, 200], [1157, 180], [1157, 240], [1157, 400]]) {
			const page = await browser.newPage({ viewport: { width, height } });
			await page.route("http://localhost:8907/**", (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
				if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
				if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: objects } });
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost:8907/workspace/graph");
			await page.addStyleTag({ content: `${core}\n${own}` });
			await page.addScriptTag({ content: js });
			await page.getByPlaceholder("Find artifacts, objects and links…").fill("Bo");
			await page.locator(".gg-import-results button").first().waitFor();
			await page.locator(".gg-import-results button").first().click();
			const preview = page.locator(".gg-import-preview");
			expect(await preview.count()).toBe(1);
			expect(await preview.evaluate((element) => ({ empty: !element.querySelector(".gx-prop"), displayed: getComputedStyle(element).display !== "none" }))).toEqual({ empty: true, displayed: false });
			if (width === 320) {
				await page.locator(".gg-import-results button").nth(1).click();
				await page.locator(".gg-import").evaluate((element) => element.style.setProperty("--gg-import-max-height", "96px"));
				expect(await preview.evaluate((element) => ({ populated: !!element.querySelector(".gx-prop"), displayed: getComputedStyle(element).display !== "none" }))).toEqual({ populated: true, displayed: true });
			}
			const button = page.getByRole("button", { name: "Import", exact: true });
			await page.waitForFunction(() => !document.querySelector(".bp6-overlay-enter-active"));
			const panel = await page.locator(".gg-import").boundingBox();
			const box = await button.boundingBox();
			if (!panel || !box) throw new Error("Import panel or button not found");
			expect(panel.y).toBeGreaterThanOrEqual(0);
			expect(panel.y + panel.height).toBeLessThanOrEqual(height);
			expect(box.y + box.height).toBeLessThanOrEqual(panel.y + panel.height);
			await button.click();
			expect(await page.locator(`[data-node="City:${width === 320 ? "c1" : "c0"}"]`).count()).toBe(1);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
