import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("mention chips drop their hover fade under reduced motion", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><span class="gx-ds-chip">Mention</span></body></html>');
		await page.addStyleTag({ content: css });
		const chip = page.locator(".gx-ds-chip");
		const duration = () => chip.evaluate((element) => getComputedStyle(element).transitionDuration);
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await duration()).toBe("0.12s");
		await page.emulateMedia({ reducedMotion: "reduce" });
		expect(await duration()).toBe("0s");
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await duration()).toBe("0.12s");
	} finally {
		await browser.close();
	}
});
