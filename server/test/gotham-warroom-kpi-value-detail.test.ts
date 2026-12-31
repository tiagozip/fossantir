import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = await Bun.file(new URL("../../web/gotham/warroom.css", import.meta.url)).text();

const html = `<html class="bp6-dark"><body class="bp6-dark" style="margin:0"><div class="gx-wr gx-wr-collapsed"><header class="gx-wr-head"></header><aside class="gx-wr-side"></aside><main class="gx-wr-main"><div class="gx-wr-card gx-wr-kpis"><div class="gx-wr-kpi"><span class="gx-wr-kpi-label">Updates today</span><span class="gx-wr-kpi-value">9007199254740991<span class="gx-wr-up">↑15</span></span></div><div class="gx-wr-kpi"><span class="gx-wr-kpi-label">Owners</span><span class="gx-wr-kpi-value">24</span></div></div></main></div></body></html>`;

test("War Room summary values stay inside compact KPI cards without hiding the count", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 200, height: 600 } });
		await page.setContent(html);
		await page.addStyleTag({ content: styles });
		const value = page.locator(".gx-wr-kpi-value").first();
		for (const width of [200, 240, 320, 1120]) {
			await page.setViewportSize({ width, height: 600 });
			const result = await value.evaluate((element) => {
				const card = element.closest(".gx-wr-card") as HTMLElement;
				const range = document.createRange();
				range.selectNodeContents(element);
				return {
					textEnd: range.getBoundingClientRect().right,
					cardEnd: card.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(card).paddingRight),
					visible: getComputedStyle(element).visibility,
					content: element.textContent,
				};
			});
			expect(result.textEnd).toBeLessThanOrEqual(result.cardEnd + 1);
			expect(result.visible).toBe("visible");
			expect(result.content).toContain("9007199254740991");
		}
	} finally {
		await browser.close();
	}
});
