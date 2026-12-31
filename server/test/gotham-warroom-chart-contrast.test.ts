import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = await Bun.file(new URL("../../web/gotham/warroom.css", import.meta.url)).text();

test("chart legend markers remain visible in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ forcedColors: "active" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wr-donut"><ul><li><span class="gx-wr-swatch" style="background: #4c90f0"></span><span>Owner</span></li></ul></div><div class="gx-wr-chart"><ul><li><span class="gx-wr-dot" style="background: #5bb867"></span><span>Author</span></li></ul></div></body></html>');
		await page.addStyleTag({ content: styles });
		for (const selector of [".gx-wr-swatch", ".gx-wr-dot"]) {
			const marker = page.locator(selector);
			const visibility = await marker.evaluate((element) => {
				const style = getComputedStyle(element);
				return { border: style.borderTopStyle, width: Number.parseFloat(style.borderTopWidth), color: style.borderTopColor, text: style.color };
			});
			expect(visibility.border).toBe("solid");
			expect(visibility.width).toBeGreaterThanOrEqual(1);
			expect(visibility.color).toBe(visibility.text);
		}
		await page.emulateMedia({ forcedColors: "none" });
		for (const selector of [".gx-wr-swatch", ".gx-wr-dot"]) expect(await page.locator(selector).evaluate((element) => getComputedStyle(element).borderTopStyle)).toBe("none");
	} finally {
		await browser.close();
	}
});
