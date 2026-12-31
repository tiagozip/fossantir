import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("context submenu keyboard navigation enters commands and returns to their parent", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		await page.route("http://localhost/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim().startsWith("AllCtrl+A"), undefined, { timeout: 3000 });
		expect(await page.evaluate(() => document.activeElement?.closest("ul")?.classList.contains("gg-menu"))).toBe(false);
		await page.keyboard.press("ArrowLeft");
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim().startsWith("Select on graph"))).toBe(true);
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim().startsWith("AllCtrl+A"));
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Invert");
		await page.keyboard.press("Enter");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		expect(await node.getAttribute("aria-pressed")).toBe("false");
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		const style = page.locator('.gg-menu > .bp6-submenu > [role="menuitem"]').filter({ hasText: /^Style/ });
		await style.focus();
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.textContent?.trim().startsWith("Color"));
		await page.keyboard.press("ArrowRight");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "#8F99A8");
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#7961DB");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowLeft");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("#7961DB");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Enter");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		expect(await node.locator(".gx-icon").evaluate((el) => getComputedStyle(el).fill)).toBe("rgb(209, 152, 11)");
	} finally {
		await browser.close();
	}
});
