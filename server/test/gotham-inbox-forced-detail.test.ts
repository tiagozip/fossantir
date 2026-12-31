import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps unread markers distinguishable in forced colors", async () => {
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/inbox.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark" style="color-scheme:light dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-ib"><span class="gx-ib-dot"></span><span class="gx-ib-dot gx-ib-unread"></span><span id="canvas" style="background:Canvas;color:CanvasText"></span><span class="gx-ib-count">1</span></div></body></html>`);
		const dots = page.locator(".gx-ib-dot");
		const paint = (index: number) => dots.nth(index).evaluate((element) => {
			const style = getComputedStyle(element);
			return { background: style.backgroundColor, width: style.width, height: style.height };
		});
		const normalRead = await paint(0);
		const normalUnread = await paint(1);
		expect(normalRead.background).not.toBe(normalUnread.background);
		const pill = page.locator(".gx-ib-count");
		const pillPaint = () => pill.evaluate((element) => {
			const style = getComputedStyle(element);
			return { width: style.minWidth, height: style.height, outline: style.outlineStyle, ink: style.outlineColor, offset: style.outlineOffset };
		});
		const normalPill = await pillPaint();
		expect(normalPill.outline).toBe("none");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forcedRead = await paint(0);
			const forcedUnread = await paint(1);
			const canvas = await page.locator("#canvas").evaluate((element) => getComputedStyle(element).backgroundColor);
			expect(forcedRead.background).not.toBe(forcedUnread.background);
			expect(forcedUnread.background).not.toBe(canvas);
			expect(forcedUnread.width).toBe(normalUnread.width);
			expect(forcedUnread.height).toBe(normalUnread.height);
			const canvasText = await page.locator("#canvas").evaluate((element) => getComputedStyle(element).color);
			expect(await pillPaint()).toEqual({ width: normalPill.width, height: normalPill.height, outline: "solid", ink: canvasText, offset: "-1px" });
		}
	} finally {
		await browser.close();
	}
});
