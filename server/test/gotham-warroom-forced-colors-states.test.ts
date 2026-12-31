import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
const gotham = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
const warroom = await Bun.file(new URL("web/gotham/warroom.css", root)).text();

const markup = `<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wr"><header class="gx-wr-head"><nav class="gx-wr-tabs"><button class="bp6-button bp6-minimal bp6-active" aria-pressed="true">Charts</button><button class="bp6-button bp6-minimal" aria-pressed="false">Tasks</button></nav></header><aside class="gx-wr-side"><button class="bp6-button bp6-minimal gx-plain gx-wr-facet gx-active" aria-pressed="true">Active</button><button class="bp6-button bp6-minimal gx-plain gx-wr-facet" aria-pressed="false">Resolved</button></aside></div></body></html>`;

test("selected tabs and facets remain distinct in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		for (const colorScheme of ["light", "dark"] as const) {
			const page = await browser.newPage({ forcedColors: "active", colorScheme });
			await page.setContent(markup);
			await page.addStyleTag({ content: `${core}\n${gotham}\n${warroom}` });
			for (const selector of [".gx-wr-tabs [aria-pressed=true]", ".gx-wr-facet[aria-pressed=true]"]) {
				const state = await page.locator(selector).evaluate((element) => {
					const style = getComputedStyle(element);
					return { width: Number.parseFloat(style.outlineWidth), style: style.outlineStyle, color: style.outlineColor, offset: style.outlineOffset };
				});
				expect(state.style).toBe("solid");
				expect(state.width).toBeGreaterThanOrEqual(2);
				expect(state.offset).toBe("-2px");
				expect(state.color).not.toBe("rgba(0, 0, 0, 0)");
			}
			for (const selector of [".gx-wr-tabs [aria-pressed=false]", ".gx-wr-facet[aria-pressed=false]"])
				expect(await page.locator(selector).evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
