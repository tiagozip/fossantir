import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
const gotham = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
const warroom = await Bun.file(new URL("web/gotham/warroom.css", root)).text();

test("War Room facet counts keep space from long labels and bars", async () => {
	const browser = await chromium.launch();
	try {
		for (const width of [200, 140]) {
			const page = await browser.newPage({ viewport: { width: 640, height: 320 } });
			await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-shell"><aside class="gx-wr-side" style="width:${width}px"><div class="gx-wr-facets"><button class="bp6-button bp6-minimal gx-plain gx-wr-facet"><span class="bp6-button-text"><span class="gx-wr-ellipsis" title="Warehouse inventory review">Warehouse inventory review</span><span class="gx-wr-facet-n">128400</span><span class="gx-wr-bar"><span style="width:75%"></span></span></span></button></div></aside></div></body></html>`);
			await page.addStyleTag({ content: `${core}\n${gotham}\n${warroom}` });
			const layout = await page.evaluate(() => {
				const facet = document.querySelector(".gx-wr-facet") as HTMLElement;
				const label = document.querySelector(".gx-wr-ellipsis") as HTMLElement;
				const count = document.querySelector(".gx-wr-facet-n") as HTMLElement;
				const bar = document.querySelector(".gx-wr-bar") as HTMLElement;
				const range = document.createRange();
				range.selectNodeContents(count);
				const text = range.getBoundingClientRect();
				const labelBox = label.getBoundingClientRect();
				const countBox = count.getBoundingClientRect();
				const barBox = bar.getBoundingClientRect();
				const facetBox = facet.getBoundingClientRect();
				return {
					labelRight: labelBox.right,
					countLeft: countBox.left,
					textLeft: text.left,
					textRight: text.right,
					barLeft: barBox.left,
					barRight: barBox.right,
					facetRight: facetBox.right,
				};
			});
			expect(layout.textLeft).toBeGreaterThanOrEqual(layout.countLeft - 0.5);
			expect(layout.textLeft).toBeGreaterThanOrEqual(layout.labelRight + 4);
			expect(layout.barLeft).toBeGreaterThanOrEqual(layout.textRight + 3);
			expect(layout.barRight).toBeLessThanOrEqual(layout.facetRight - 11.5);
			await page.close();
		}
	} finally {
		await browser.close();
	}
});
