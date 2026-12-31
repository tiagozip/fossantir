import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("clear a search that hides all retained positions without retrying the feed", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-filter-error.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((output) => output.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addScriptTag({ content: await js.text() });
		const search = page.getByRole("textbox", { name: "Search tracks" });
		await search.fill("No such van");
		expect(await page.getByText("No matching tracks", { exact: true }).count()).toBe(1);
		expect(await page.getByText("Track updates unavailable", { exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Clear filters" }).press("Enter");
		await page.getByRole("heading", { name: "Van 5" }).waitFor();
		expect(await search.evaluate((input) => document.activeElement === input)).toBe(true);
		expect(await page.evaluate(() => document.body.dataset.retry)).toBeUndefined();
	} finally {
		await browser.close();
	}
}, 240_000);
