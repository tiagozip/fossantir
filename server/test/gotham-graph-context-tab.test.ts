import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Tab closes the node context menu and keeps focus outside the portal", async () => {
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
		const menu = page.locator(".gg-context-menu .gg-menu");
		for (const key of ["Tab", "Shift+Tab"]) {
			for (let cycle = 0; cycle < 3; cycle++) {
				await node.focus();
				await page.keyboard.press("Shift+F10");
				await menu.waitFor({ state: "visible" });
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
				await page.keyboard.press(key);
				await menu.waitFor({ state: "hidden" });
				await page.waitForTimeout(60);
				expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
			}
		}
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-context-menu"));
		await page.clock.install();
		await page.clock.pauseAt(new Date(Date.now() + 200));
		await page.keyboard.press("Escape");
		expect(await node.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Layout");
		await page.clock.resume();
		await menu.waitFor({ state: "detached" });
		const row = page.locator(".gg-row").last();
		await row.focus();
		await page.keyboard.press("Shift+F10");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gg-bucket-menu"));
		await page.clock.pauseAt(new Date(Date.now() + 500));
		await page.keyboard.press("Escape");
		expect(await row.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
	} finally {
		await browser.close();
	}
});
