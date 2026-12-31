import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = await Bun.file(new URL("../../web/gotham/warroom.css", import.meta.url)).text();

test("War Room summary tiles retain their inset in narrow cards", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 200, height: 600 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark" style="margin:0"><div class="gx-wr gx-wr-collapsed"><header class="gx-wr-head"></header><aside class="gx-wr-side"></aside><main class="gx-wr-main"><div class="gx-wr-card gx-wr-kpis">${["Linked objects", "Updates today"].map((label) => `<div class="gx-wr-kpi"><span class="gx-wr-kpi-label">${label}</span><span class="gx-wr-kpi-value">12</span></div>`).join("")}</div></main></div></body></html>`);
		await page.addStyleTag({ content: styles });
		const card = page.locator(".gx-wr-kpis");
		const measure = () => card.evaluate((element) => {
			const tiles = [...element.querySelectorAll(".gx-wr-kpi")].map((tile) => tile.getBoundingClientRect());
			return { inset: element.getBoundingClientRect().right - Math.max(...tiles.map((tile) => tile.right)), firstTop: tiles[0].top, lastTop: tiles[1].top };
		});
		const compact = await measure();
		expect(compact.inset).toBeCloseTo(24);
		expect(compact.lastTop).toBeGreaterThan(compact.firstTop);
		await page.setViewportSize({ width: 1120, height: 600 });
		const wide = await measure();
		expect(wide.inset).toBeCloseTo(24);
		expect(wide.lastTop).toBe(wide.firstTop);
	} finally {
		await browser.close();
	}
});
