import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("right-clicking another track card while a menu is open moves the menu to that card", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-list.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((o) => o.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
		await page.route("**/gotham/api/users/me/prefs", (route) => route.fulfill({ json: { trackIds: [] } }));
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addScriptTag({ content: await js.text() });
		const cards = page.locator(".gx-track-card");
		const center = page.getByRole("menuitem", { name: "Center on map" });
		const focusedText = () => page.evaluate(() => document.activeElement?.textContent ?? "");
		const menuTop = () => page.locator("ul.bp6-menu").evaluate((node) => node.getBoundingClientRect().top);

		await cards.nth(0).click({ button: "right" });
		await center.waitFor();
		const first = await menuTop();
		const second = await cards.nth(1).boundingBox();
		if (!second) throw new Error("No second card");
		await page.mouse.click(second.x + 10, second.y + 10, { button: "right" });
		await page.waitForFunction(() => document.querySelectorAll("ul.bp6-menu").length === 1 && document.activeElement?.getAttribute("role") === "menuitem", undefined, { timeout: 4000 });
		expect(await page.locator("ul.bp6-menu").count()).toBe(1);
		expect(await menuTop()).toBeGreaterThan(first);
		expect(await focusedText()).toBe("Center on map");

		await page.keyboard.press("Escape");
		await center.waitFor({ state: "detached" });
		expect(await page.locator("ul.bp6-menu").count()).toBe(0);

		const outside = page.getByRole("textbox", { name: "Search tracks" });
		const box = await outside.boundingBox();
		if (!box) throw new Error("No search box");
		await cards.nth(0).click({ button: "right" });
		await center.waitFor();
		await page.mouse.click(box.x + 20, box.y + 10, { button: "right" });
		await center.waitFor({ state: "detached" });
		await page.waitForTimeout(300);
		expect(await page.locator("ul.bp6-menu").count()).toBe(0);
	} finally {
		await browser.close();
	}
});
