import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;
const css = (await Promise.all([
	Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text(),
	Bun.file(`${root}/web/gotham/gotham.css`).text(),
])).join("\n");

test("Workbench Profile values retain readable width in narrow panes without changing desktop columns", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><aside class="gx-wb-panel" style="width:466px;flex:none"><div class="gx-wb-panel-scroll"><dl class="gx-props"><div class="gx-prop"><dt>Service district</dt><dd>Records review</dd></div></dl></div></aside></body></html>`);
		const label = page.locator("dt");
		const value = page.locator("dd");
		expect(await label.evaluate((el) => el.getBoundingClientRect().width)).toBe(120);
		for (const width of [160, 200, 240, 320]) {
			await page.locator(".gx-wb-panel").evaluate((el, width) => { (el as HTMLElement).style.width = `${width}px`; }, width);
			const bounds = await value.boundingBox();
			expect(bounds?.width).toBeGreaterThanOrEqual(width * 0.35);
			expect(await value.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		}
	} finally {
		await browser.close();
	}
});
