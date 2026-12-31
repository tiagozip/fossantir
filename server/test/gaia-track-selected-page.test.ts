import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("selecting a map marker reveals its track beyond the initial page", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-selected-page.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addStyleTag({ content: '.gx-track-panel-scroll { max-height: 300px; overflow-y: auto; }' });
		await page.addScriptTag({ content: await js.text() });
		expect(await page.getByRole("heading", { name: "Van 55" }).count()).toBe(0);
		await page.getByRole("button", { name: "Select map marker" }).click();
		await page.locator('[data-selected="true"]').getByRole("heading", { name: "Van 55" }).waitFor({ timeout: 2000 });
		expect(await page.locator('[data-selected="true"]').getByRole("heading", { name: "Van 55" }).count()).toBe(1);
		await page.getByRole("button", { name: "Show more tracks" }).press("Enter");
		await page.getByRole("heading", { name: "Van 105", exact: true }).waitFor();
		expect(await page.locator(".gx-track-panel-scroll").evaluate((list) => {
			const focused = document.activeElement;
			if (!focused?.closest(".gx-track-card")?.querySelector("h3")?.textContent?.includes("Van 101")) return false;
			const button = focused.getBoundingClientRect();
			const region = list.getBoundingClientRect();
			return button.top >= region.top && button.bottom <= region.bottom;
		})).toBe(true);
	} finally {
		await browser.close();
	}
}, 240_000);
