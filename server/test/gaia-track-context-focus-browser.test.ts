import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("right-click track menu returns focus to the card after Escape and item activation", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-menu.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((o) => o.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addScriptTag({ content: await js.text() });
		const center = page.getByRole("menuitem", { name: "Center on map" });
		const openContextMenu = async () => {
			await page.locator(".gx-track-card").click({ button: "right" });
			await center.waitFor();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem", undefined, { timeout: 2000 });
		};
		const awaitMore = () => page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "More actions for Van 5", undefined, { timeout: 2000 });

		await openContextMenu();
		await page.keyboard.press("Escape");
		await center.waitFor({ state: "detached" });
		await awaitMore();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("More actions for Van 5");

		await openContextMenu();
		await page.keyboard.press("Enter");
		await center.waitFor({ state: "detached" });
		await awaitMore();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("More actions for Van 5");

		await openContextMenu();
		await page.keyboard.press("End");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Assign task");
		await page.keyboard.press("Enter");
		await page.getByRole("dialog", { name: "Assign task" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.id === "gx-track-task", undefined, { timeout: 2000 });
		await page.keyboard.press("Escape");
		await page.getByRole("dialog", { name: "Assign task" }).waitFor({ state: "detached" });
		await awaitMore();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("More actions for Van 5");

		await openContextMenu();
		const search = page.getByRole("textbox", { name: "Search tracks" });
		const box = await search.boundingBox();
		if (!box) throw new Error("No search box");
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await center.waitFor({ state: "detached" });
		await page.waitForTimeout(200);
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).not.toBe("More actions for Van 5");
	} finally {
		await browser.close();
	}
});
