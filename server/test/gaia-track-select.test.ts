import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("clicking a card body or the menu item selects the track, buttons do not", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-select.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((o) => o.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<body class="bp6-dark"><div id="root"></div></body>');
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addScriptTag({ content: await js.text() });
		const selected = () => page.evaluate(() => document.body.dataset.select ?? "");
		await page.getByRole("button", { name: /Follow/ }).first().click();
		await page.getByRole("button", { name: "Assign task" }).click();
		await page.getByRole("dialog").waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("dialog").waitFor({ state: "hidden" });
		expect(await selected()).toBe("");
		await page.getByRole("heading", { name: "Van 5" }).click();
		expect(await selected()).toBe("5;");
		expect(await page.evaluate(() => document.body.dataset.follow)).toBe("fleet/5");
		await page.getByRole("button", { name: "More actions for Van 5" }).press("Enter");
		await page.getByRole("menuitem", { name: "Show in Selection" }).click();
		expect(await selected()).toBe("5;5;");
		await page.getByRole("button", { name: "Assign task" }).dblclick();
		await page.getByRole("dialog").waitFor();
		await page.keyboard.press("Escape");
		await page.getByRole("dialog").waitFor({ state: "hidden" });
		expect(await page.evaluate(() => document.body.dataset.center ?? "")).toBe("");
		await page.getByRole("heading", { name: "Van 5" }).dblclick();
		expect(await page.evaluate(() => document.body.dataset.center)).toBe("5;");
	} finally {
		await browser.close();
	}
}, 240_000);
