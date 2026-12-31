import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia legend and bookmarks remain scrollable with many entries", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 480 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const frame = await Bun.file(join(root, "web/gotham/gaia-frame.css")).text();
		const entries = Array.from({ length: 60 }, (_, i) => `<div class="gx-legend-row">Entry ${i + 1}</div>`).join("");
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>* { box-sizing: border-box }</style><style>${css}\n${frame}</style><div class="gx-legend">${entries}</div><div class="gx-gaia-bookmarks">${entries}</div></body></html>`);
		for (const selector of [".gx-legend", ".gx-gaia-bookmarks"]) {
			const menu = page.locator(selector);
			const initial = await menu.evaluate((element: HTMLElement) => ({ height: element.clientHeight, scrollHeight: element.scrollHeight, overflow: getComputedStyle(element).overflowY }));
			expect(initial.height).toBeLessThanOrEqual(464);
			expect(initial.scrollHeight).toBeGreaterThan(initial.height);
			expect(initial.overflow).toBe("auto");
			await menu.evaluate((element: HTMLElement) => { element.scrollTop = element.scrollHeight; });
			expect(await menu.evaluate((element: HTMLElement) => element.scrollTop)).toBeGreaterThan(0);
		}
	} finally {
		await browser.close();
	}
});
