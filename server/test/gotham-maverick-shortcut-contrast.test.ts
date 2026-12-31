import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("transport shortcut keycaps retain their boundaries in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ forcedColors: "active", colorScheme: "light" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv-transport"><span class="gx-mv-keys"><kbd>A</kbd> confirm <kbd>R</kbd> dismiss <kbd>1</kbd>-<kbd>4</kbd> relabel <kbd>N</kbd>/<kbd>P</kbd> image</span></div></body></html>');
		await page.addStyleTag({ content: css });
		const keys = page.locator(".gx-mv-keys kbd");
		expect(await keys.count()).toBe(6);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const paint = await keys.evaluateAll((elements) => elements.map((element) => {
				const style = getComputedStyle(element);
				return { outline: style.outlineWidth, outlineStyle: style.outlineStyle, outlineColor: style.outlineColor, color: style.color, background: style.backgroundColor };
			}));
			for (const item of paint) {
				expect(item.outline).toBe("1px");
				expect(item.outlineStyle).toBe("solid");
				expect(item.outlineColor).not.toBe(item.background);
				expect(item.color).not.toBe(item.background);
			}
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await keys.evaluateAll((elements) => elements.map((element) => getComputedStyle(element).outlineWidth))).toEqual(Array.from({ length: 6 }, () => "0px"));
	} finally {
		await browser.close();
	}
});
