import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("Escape in Search tracks clears the query first, then leaves the field", async () => {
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
		const search = page.getByRole("textbox", { name: "Search tracks" });
		const cards = page.locator(".gx-track-card");
		const focused = () => search.evaluate((input) => document.activeElement === input);

		await search.fill("Harbor");
		await page.waitForFunction(() => document.querySelectorAll(".gx-track-card").length === 1);
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.querySelectorAll(".gx-track-card").length === 50);
		expect(await search.inputValue()).toBe("");
		expect(await focused()).toBe(true);

		await page.keyboard.press("Escape");
		expect(await focused()).toBe(false);
		expect(await cards.count()).toBe(50);

		await search.fill("Delivery");
		await page.waitForFunction(() => document.querySelectorAll(".gx-track-card").length === 49);
		await page.getByRole("button", { name: "Show more tracks" }).waitFor({ state: "detached" });
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.querySelectorAll(".gx-track-card").length === 50);
		expect(await page.getByRole("button", { name: "Show more tracks" }).count()).toBe(1);
		expect(await focused()).toBe(true);

		await search.fill("Harbor");
		await page.waitForFunction(() => document.querySelectorAll(".gx-track-card").length === 1);
		await search.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
		await page.waitForTimeout(200);
		expect(await search.inputValue()).toBe("Harbor");
		expect(await cards.count()).toBe(1);
	} finally {
		await browser.close();
	}
});
