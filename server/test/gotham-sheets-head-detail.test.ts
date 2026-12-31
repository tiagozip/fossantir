import { expect, test } from "bun:test";
import { chromium } from "playwright";

const core = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
const shared = await Bun.file("web/gotham/gotham.css").text();
const sheets = await Bun.file("web/gotham/sheets.css").text();

test("header status message matches sibling metadata typography and wraps inside narrow frames", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		const message = `Could not copy: ${"clipboard_permission_denied_".repeat(8)}`;
		await page.setContent(
			`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-head"><span class="gx-sh-title-text">Subjects</span><span class="gx-toolbar-spacer"></span><span class="gx-muted" role="status">${message}</span><span class="gx-sh-count">12 rows</span></div><div class="gx-sh-body"></div></div></div></body></html>`,
		);
		const narrow = await page.evaluate(() => {
			const lum = (color: string) => {
				const [r, g, b] = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
				return r * 0.2126 + g * 0.7152 + b * 0.0722;
			};
			const head = document.querySelector(".gx-sh-head") as HTMLElement;
			const frame = document.querySelector(".gx-sh-frame") as HTMLElement;
			const status = document.querySelector('.gx-sh-head [role="status"]') as HTMLElement;
			const count = document.querySelector(".gx-sh-count") as HTMLElement;
			const fg = lum(getComputedStyle(status).color);
			const bg = lum(getComputedStyle(frame).backgroundColor);
			return {
				statusFontSize: getComputedStyle(status).fontSize,
				countFontSize: getComputedStyle(count).fontSize,
				statusRight: status.getBoundingClientRect().right,
				countRight: count.getBoundingClientRect().right,
				headRight: head.getBoundingClientRect().right,
				headOverflow: head.scrollWidth > head.clientWidth,
				docWidth: document.documentElement.scrollWidth,
				text: status.textContent,
				contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
			};
		});
		expect(narrow.text).toBe(message);
		expect(narrow.statusFontSize).toBe(narrow.countFontSize);
		expect(narrow.statusFontSize).toBe("13px");
		expect(narrow.statusRight).toBeLessThanOrEqual(narrow.headRight);
		expect(narrow.countRight).toBeLessThanOrEqual(narrow.headRight);
		expect(narrow.headOverflow).toBe(false);
		expect(narrow.docWidth).toBeLessThanOrEqual(320);
		expect(narrow.contrast).toBeGreaterThanOrEqual(4.5);

		await page.setViewportSize({ width: 1280, height: 720 });
		await page.locator('.gx-sh-head [role="status"]').evaluate((el) => {
			el.textContent = "Saved 10:30";
		});
		const desktop = await page.evaluate(() => {
			const head = document.querySelector(".gx-sh-head") as HTMLElement;
			const status = document.querySelector('.gx-sh-head [role="status"]') as HTMLElement;
			const count = document.querySelector(".gx-sh-count") as HTMLElement;
			return {
				statusFontSize: getComputedStyle(status).fontSize,
				statusHeight: status.getBoundingClientRect().height,
				countHeight: count.getBoundingClientRect().height,
				headOverflow: head.scrollWidth > head.clientWidth,
			};
		});
		expect(desktop.statusFontSize).toBe("13px");
		expect(desktop.statusHeight).toBeCloseTo(desktop.countHeight, 0);
		expect(desktop.headOverflow).toBe(false);
	} finally {
		await browser.close();
	}
});
