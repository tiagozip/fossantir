import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("selected Globe filter facets remain distinguishable in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
		const css = await Bun.file("web/gotham/gotham.css").text();
		const frame = await Bun.file("web/gotham/gaia-frame.css").text();
		const states = await Bun.file("web/gotham/gaia-filter-states.css").text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${css}\n${frame}\n${states}</style></head><body class="bp6-dark"><main class="gx-gaia"><aside class="gx-fp"><div class="gx-fp-scroll"><button class="bp6-button bp6-minimal gx-fp-row gx-on" aria-pressed="true">Oslo</button><button class="bp6-button bp6-minimal gx-fp-row" aria-pressed="false">London</button></div></aside></main></body></html>`);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const styles = await page.locator(".gx-fp-row").evaluateAll((elements) => elements.map((element) => {
				const css = getComputedStyle(element);
				return { color: css.color, background: css.backgroundColor, outline: css.outlineStyle, width: css.outlineWidth, outlineColor: css.outlineColor, offset: css.outlineOffset };
			}));
			expect(styles[0].outline).toBe("solid");
			expect(styles[0].width).toBe("1px");
			expect(styles[0].outlineColor).not.toBe(styles[0].background);
			expect(Number.parseFloat(styles[0].offset)).toBeLessThan(0);
			expect(styles[1].outline).toBe("none");
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await page.locator(".gx-fp-row.gx-on").evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
	} finally {
		await browser.close();
	}
}, 240_000);
