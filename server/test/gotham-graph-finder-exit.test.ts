import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("dismissed Finder results leave the tab order before the exit animation ends", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		await page.route("http://localhost/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", __title: "Boston" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/graph");
		await page.addStyleTag({ content: `${css}\n${own}` });
		await page.addScriptTag({ content: js });
		const input = page.getByRole("textbox", { name: "Find objects to add" });
		const row = page.locator(".gg-import-results button");
		const results = page.locator(".gg-import");
		await input.fill("Boston");
		await row.waitFor();
		await input.press("ArrowDown");
		expect(await row.evaluate((button) => button === document.activeElement)).toBe(true);
		await page.clock.install();
		await page.clock.pauseAt(new Date(Date.now() + 200));
		await page.keyboard.press("Escape");
		expect(await input.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await results.evaluate((el) => !!el.closest("[inert]"))).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => !!document.activeElement?.closest(".gg-import"))).toBe(false);
		await page.clock.resume();
		await results.waitFor({ state: "detached" });
		await input.press("ArrowDown");
		await row.waitFor();
		await input.press("ArrowDown");
		expect(await row.evaluate((button) => button === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
});
