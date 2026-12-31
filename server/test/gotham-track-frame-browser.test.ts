import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

const fixture = resolve(import.meta.dir, "fixtures/gotham-track-frame.html");

test("Gaia track frame keeps its map boundary and search surface in Chromium", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1450, height: 881 }, deviceScaleFactor: 2 });
		await page.goto(`file://${fixture}`);
		const geometry = await page.locator(".gx-track-panel").evaluate((panel) => {
			const head = panel.querySelector<HTMLElement>(".gx-track-panel-head");
			const tools = panel.querySelector<HTMLElement>(".gx-track-panel-tools");
			const scroll = panel.querySelector<HTMLElement>(".gx-track-panel-scroll");
			const rect = panel.getBoundingClientRect();
			return {
				width: rect.width,
				headerHeight: head?.getBoundingClientRect().height,
				toolsHeight: tools?.getBoundingClientRect().height,
				scrollOverflow: scroll && getComputedStyle(scroll).overflowY,
				scrollBackground: scroll && getComputedStyle(scroll).backgroundColor,
				railWidth: panel.previousElementSibling?.getBoundingClientRect().width,
				mapLeft: panel.nextElementSibling?.getBoundingClientRect().left,
			};
		});

		expect(geometry.width).toBeGreaterThanOrEqual(315);
		expect(geometry.width).toBeLessThanOrEqual(316);
		expect(geometry.headerHeight).toBeGreaterThanOrEqual(40);
		expect(geometry.headerHeight).toBeLessThanOrEqual(41);
		expect(geometry.toolsHeight).toBeGreaterThanOrEqual(40);
		expect(geometry.toolsHeight).toBeLessThanOrEqual(41);
		expect(geometry.scrollOverflow).toBe("auto");
		expect(geometry.scrollBackground).toBe("rgb(40, 45, 52)");
		expect(geometry.railWidth).toBeGreaterThanOrEqual(36);
		expect(geometry.railWidth).toBeLessThanOrEqual(37);
		expect(geometry.mapLeft).toBeGreaterThanOrEqual(352);
		expect(geometry.mapLeft).toBeLessThanOrEqual(353);
		const search = page.getByPlaceholder("Search tracks");
		expect(await search.evaluate((input) => getComputedStyle(input).backgroundColor)).toBe("rgb(49, 53, 62)");
		await search.focus();
		expect(await search.evaluate((input) => getComputedStyle(input).boxShadow)).not.toBe("none");
		await search.fill("delivery");
		expect(await search.inputValue()).toBe("delivery");
	} finally {
		await browser.close();
	}
});
