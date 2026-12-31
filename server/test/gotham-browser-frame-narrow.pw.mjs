import { expect } from "bun:test";
import { chromium } from "playwright";
import { join } from "node:path";

const entry = join(import.meta.dir, "fixtures/browser-frame.tsx");
const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife" });
if (!build.success) throw new Error(build.logs.map((log) => log.message).join("\n"));
const js = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
const css = (await Promise.all(["../../node_modules/@blueprintjs/core/lib/css/blueprint.css", "../../web/gotham/gotham.css", "../../web/gotham/browser.css"].map((path) => Bun.file(join(import.meta.dir, path)).text()))).join("\n");
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 200, height: 480 } });
	await page.setContent(`<html class="bp6-dark"><head><style>*{box-sizing:border-box}body{margin:0}.gx-br{display:flex;flex-direction:column;height:100%}${css}</style></head><body class="bp6-dark"><div id="root"></div></body></html>`);
	await page.addScriptTag({ content: js });
	const top = page.locator(".gx-br-top");
	const count = page.locator(".gx-br-top-count");
	const action = page.getByRole("button", { name: "New document", exact: true });
	await action.waitFor();
	await page.setViewportSize({ width: 1171, height: 480 });
	const lead = await top.locator(".bp6-button:first-child").evaluate((element) => {
		const icon = element.querySelector(".bp6-icon")?.getBoundingClientRect();
		const label = element.querySelector(".bp6-button-text")?.getBoundingClientRect();
		return { iconX: icon?.x, iconWidth: icon?.width, iconHeight: icon?.height, labelX: label?.x };
	});
	expect(lead).toEqual({ iconX: 14, iconWidth: 11, iconHeight: 11, labelX: 29 });
	for (const width of [320, 240, 200]) {
		await page.setViewportSize({ width, height: 480 });
		expect(await top.evaluate((element) => element.getBoundingClientRect().height)).toBe(32);
		expect(await count.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThanOrEqual(16);
		expect(await top.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width);
		expect(await top.locator(".gx-br-top-sep").evaluate((element) => element.getBoundingClientRect().width)).toBe(1);
		expect(await action.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(width);
	}
	await action.click();
	expect(await page.getByRole("button", { name: "New document reached" }).isVisible()).toBe(true);
} finally {
	await browser.close();
}
