import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const css = await Bun.file(new URL("../../web/gotham/browser.css", import.meta.url)).text();

test("preserves Browser frame rules and resize focus in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.setContent(`<html class="bp6-dark"><head><style>*{box-sizing:border-box}body{margin:0}.gx-br{height:100vh}${css}</style></head><body class="bp6-dark"><div class="gx-br"><header class="gx-br-top"><span class="gx-br-top-sep"></span></header><div class="gx-br-cols"><aside class="gx-br-filters"><header class="gx-br-filters-head">Filters</header></aside><div class="gx-br-resizer" tabindex="0"></div><section class="gx-br-results"><header class="gx-br-results-head">Results</header></section></div></div><div class="gx-br-bulk-menu"><div class="bp6-popover-content"></div></div><div class="gx-br-sort-menu"><div class="bp6-popover-content"></div></div><div class="gx-br-reader-menu"><div class="bp6-popover-content"></div></div><div class="gx-br-type-menu"><div class="bp6-popover-content"></div></div><div class="gx-br-result-menu"><div class="bp6-popover-content"></div></div><div class="gx-br-object-menu"><div class="bp6-popover-content"></div></div><div id="palette" style="border:1px solid CanvasText;outline:1px solid Highlight"></div></body></html>`);
		const menus = page.locator(":is(.gx-br-bulk-menu, .gx-br-sort-menu, .gx-br-reader-menu, .gx-br-type-menu, .gx-br-result-menu, .gx-br-object-menu) .bp6-popover-content");
		expect(await menus.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).outlineStyle))).toEqual(Array(6).fill("none"));
		const geometry = () => page.locator(".gx-br-top, .gx-br-top-sep, .gx-br-filters-head, .gx-br-results-head").evaluateAll((elements) => elements.map((element) => {
			const { x, y, width, height } = element.getBoundingClientRect();
			return [x, y, width, height];
		}));
		const normal = await geometry();
		const divider = page.locator(".gx-br-resizer");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const palette = await page.locator("#palette").evaluate((element) => {
				const style = getComputedStyle(element);
				return { text: style.borderTopColor, highlight: style.outlineColor };
			});
			expect(await page.locator(".gx-br-top").evaluate((element) => getComputedStyle(element, "::after").borderBottom)).toBe(`1px solid ${palette.text}`);
			expect(await page.locator(".gx-br-top-sep").evaluate((element) => getComputedStyle(element).borderInlineStart)).toBe(`1px solid ${palette.text}`);
			expect(await page.locator(".gx-br-filters-head").evaluate((element) => getComputedStyle(element, "::after").borderBottom)).toBe(`1px solid ${palette.text}`);
			expect(await menus.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).outline))).toEqual(Array(6).fill(`${palette.text} solid 1px`));
			await divider.evaluate((element) => (element as HTMLElement).blur());
			expect(await divider.evaluate((element) => getComputedStyle(element, "::after").opacity)).toBe("0");
			await page.keyboard.press("Tab");
			await divider.focus();
			expect(await divider.evaluate((element) => {
				const style = getComputedStyle(element, "::after");
				return [style.opacity, style.borderTopColor];
			})).toEqual(["1", palette.highlight]);
			expect(await geometry()).toEqual(normal);
		}
		await page.emulateMedia({ forcedColors: "none", colorScheme: "light" });
		expect(await menus.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).outlineStyle))).toEqual(Array(6).fill("none"));
		expect(await page.locator(".gx-br-top").evaluate((element) => getComputedStyle(element, "::after").borderBottomWidth)).toBe("0px");
		expect(await page.locator(".gx-br-top-sep").evaluate((element) => getComputedStyle(element).borderInlineStartWidth)).toBe("0px");
		expect(await page.locator(".gx-br-filters-head").evaluate((element) => getComputedStyle(element, "::after").content)).toBe("none");
		expect(await geometry()).toEqual(normal);
	} finally {
		await browser.close();
	}
});
