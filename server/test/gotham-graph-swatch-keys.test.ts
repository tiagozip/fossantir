import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keyboard users can navigate and apply toolbar color swatches", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		await node.focus();
		await page.keyboard.press("Enter");
		const trigger = page.getByRole("button", { name: "Node color" });
		await trigger.focus();
		await page.keyboard.press("Enter");
		const swatches = page.locator(".gg-swatches");
		await swatches.waitFor({ state: "visible" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "#8F99A8");
		await page.keyboard.press("ArrowRight");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#2D72D2");
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#D1980B");
		await page.keyboard.press("ArrowLeft");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#7961DB");
		await page.clock.install();
		await page.clock.pauseAt(new Date(Date.now() + 200));
		await page.keyboard.down("Enter");
		expect(await swatches.isVisible()).toBe(true);
		await page.keyboard.up("Enter");
		await page.clock.resume();
		await swatches.waitFor({ state: "hidden" });
		expect(await node.locator(".gx-icon").evaluate((el) => getComputedStyle(el).fill)).toBe("rgb(121, 97, 219)");
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "#8F99A8");
		await page.keyboard.press("End");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#F6F7F9");
		await page.keyboard.press("Home");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#8F99A8");
		await page.keyboard.press("ArrowUp");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#7961DB");
		await page.keyboard.press("Escape");
		await swatches.waitFor({ state: "hidden" });
		expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
	}
});
