import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("keeps the chart menu frame visible in both forced-color palettes", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 480, height: 240 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="bp6-popover" style="position:absolute;top:30px;left:30px"><div class="bp6-popover-content"><ul class="bp6-menu gx-xp-chart-menu"><li><a class="bp6-menu-item">Distribution</a></li><li><a class="bp6-menu-item">Statistics table</a></li></ul></div></div></body></html>');
		await page.addStyleTag({ content: css });
		const menu = page.locator(".gx-xp-chart-menu");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const paint = await menu.evaluate((node) => {
				const style = getComputedStyle(node);
				return { outline: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor, background: style.backgroundColor };
			});
			expect(paint.outline).toBe("solid");
			expect(paint.width).toBe("1px");
			expect(paint.color).not.toBe(paint.background);
			const outlined = await menu.boundingBox();
			await menu.evaluate((node) => { node.style.outline = "none"; });
			expect(await menu.boundingBox()).toEqual(outlined);
			await menu.evaluate((node) => { node.style.removeProperty("outline"); });
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		expect(await menu.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("none");
	} finally {
		await browser.close();
	}
});
