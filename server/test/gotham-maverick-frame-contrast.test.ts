import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;

test("review frame dividers remain distinct in both forced-color palettes", async () => {
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv"><aside class="gx-mv-panel"><header class="gx-mv-panel-head">Detections</header><div class="gx-mv-panel-bar">Actions</div><div class="gx-mv-cards"></div><footer class="gx-mv-panel-foot">Review</footer></aside><div class="gx-mv-stage"><div class="gx-mv-hud-bar">Image</div><div class="gx-mv-canvas"></div><div class="gx-mv-transport">Confirm</div><div class="gx-mv-strip">Images</div></div></div></body></html>');
		await page.addStyleTag({ content: css });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const seams = await page.evaluate(() => {
				const selectors = [".gx-mv-panel", ".gx-mv-panel-head", ".gx-mv-panel-bar", ".gx-mv-panel-foot", ".gx-mv-hud-bar", ".gx-mv-transport", ".gx-mv-strip"];
				return selectors.map((selector) => {
					const element = document.querySelector(selector);
					if (!element) throw new Error(`Missing ${selector}`);
					const style = getComputedStyle(element);
					const edge = selector === ".gx-mv-panel" ? "Right" : [".gx-mv-panel-foot", ".gx-mv-transport", ".gx-mv-strip"].includes(selector) ? "Top" : "Bottom";
					return { selector, width: style.getPropertyValue(`border-${edge.toLowerCase()}-width`), color: style.getPropertyValue(`border-${edge.toLowerCase()}-color`), background: style.backgroundColor };
				});
			});
			for (const seam of seams) {
				expect({ colorScheme, selector: seam.selector, width: seam.width }).toMatchObject({ width: "1px" });
				expect(seam.color).not.toBe(seam.background);
			}
		}
	} finally {
		await browser.close();
	}
}, 60000);
