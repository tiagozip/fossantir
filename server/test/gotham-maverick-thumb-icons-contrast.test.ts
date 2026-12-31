import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("image strip thumbnail icons keep contrast in forced colors and restore normal fills", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ forcedColors: "active", colorScheme: "light" });
		await page.setContent(
			'<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv-strip"><button class="bp6-button bp6-minimal gx-plain gx-mv-thumb gx-on"><span class="gx-mv-thumb-meta"><svg class="gx-icon" width="12" height="12" viewBox="0 0 16 16" style="fill:#BDADFF"><path d="M0 0h16v16H0z"/></svg><svg class="gx-icon" width="12" height="12" viewBox="0 0 16 16" style="fill:#72CA9B"><path d="M0 0h16v16H0z"/></svg></span></button><button class="bp6-button bp6-minimal gx-plain gx-mv-thumb"><span class="gx-mv-thumb-meta"><svg class="gx-icon" width="12" height="12" viewBox="0 0 16 16" style="fill:#E76A6E"><path d="M0 0h16v16H0z"/></svg><svg class="gx-icon" width="12" height="12" viewBox="0 0 16 16" style="fill:#72CA9B"><path d="M0 0h16v16H0z"/></svg></span></button></div></body></html>',
		);
		await page.addStyleTag({ content: css });
		const read = () =>
			page.evaluate(() => {
				const parse = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
				const lum = (rgb: number[]) => {
					const [r, g, b] = rgb.slice(0, 3).map((c) => c / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
					return 0.2126 * r + 0.7152 * g + 0.0722 * b;
				};
				const ratio = (fg: string, bg: string) => {
					const a = lum(parse(fg));
					const b = lum(parse(bg));
					return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
				};
				return Array.from(document.querySelectorAll(".gx-mv-thumb-meta .gx-icon")).map((icon) => {
					const meta = icon.closest(".gx-mv-thumb-meta") as Element;
					const fill = getComputedStyle(icon).fill;
					const background = getComputedStyle(meta).backgroundColor;
					return { fill, background, contrast: ratio(fill, background) };
				});
			});
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const items = await read();
			expect(items.length).toBe(4);
			for (const item of items) expect(item.contrast).toBeGreaterThanOrEqual(4.5);
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "dark" });
		expect((await read()).map((item) => item.fill)).toEqual(["rgb(189, 173, 255)", "rgb(114, 202, 155)", "rgb(231, 106, 110)", "rgb(114, 202, 155)"]);
	} finally {
		await browser.close();
	}
}, 240000);
