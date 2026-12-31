import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("toolbar separators retain the native light paint after frame styles load", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div class="gx-ds-toolbar"><span class="gx-ds-sep"></span></div></body></html>');
		await page.addStyleTag({ content: css });
		const separator = page.locator(".gx-ds-sep");
		const paint = () => separator.evaluate((element) => {
			const style = getComputedStyle(element);
			return { color: style.backgroundColor, width: style.width, height: style.height, marginLeft: style.marginLeft, marginRight: style.marginRight };
		});
		const normal = await paint();
		expect(normal).toEqual({ color: "rgb(226, 227, 229)", width: "1px", height: "18px", marginLeft: "6px", marginRight: "6px" });
		await page.emulateMedia({ forcedColors: "active" });
		expect(await separator.evaluate((element) => getComputedStyle(element).borderLeftStyle)).toBe("solid");
		await page.emulateMedia({ forcedColors: "none" });
		expect(await paint()).toEqual(normal);
	} finally {
		await browser.close();
	}
});
