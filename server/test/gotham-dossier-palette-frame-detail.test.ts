import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("color palette enclosure stays visible in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div class="bp6-popover gx-ds-color-popover"><div class="bp6-popover-content"><div class="gx-ds-colors"><button>Color</button></div></div></div></body></html>');
		await page.addStyleTag({ content: css });
		const enclosure = page.locator(".gx-ds-color-popover");
		const paint = () => enclosure.evaluate((element) => {
			const style = getComputedStyle(element);
			return { outline: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, shadow: style.boxShadow, box: [element.clientWidth, element.clientHeight] };
		});
		const normal = await paint();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme, forcedColors: "active" });
			const forced = await paint();
			expect(forced.outline).toBe("solid");
			expect(forced.width).toBe("1px");
			expect(forced.offset).toBe("-1px");
			expect(forced.box).toEqual(normal.box);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await paint()).toEqual(normal);
	} finally {
		await browser.close();
	}
});
