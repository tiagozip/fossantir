import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { PNG } from "pngjs";

const root = `${import.meta.dir}/../..`;

test("the Reviewing band stays separate from review progress in forced colors", async () => {
	const css = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><aside class="gx-mv-panel"><div class="gx-mv-context">Reviewing <span class="gx-mv-context-pill">Harbor station</span></div><div class="gx-mv-progress">0 of 2 reviewed</div></aside></body></html>');
		await page.addStyleTag({ content: css.join("\n") });
		const band = page.locator(".gx-mv-context");
		const box = await band.boundingBox();
		if (!box) throw new Error("Missing Reviewing band");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await band.boundingBox()).toEqual(box);
			const png = PNG.sync.read(await page.screenshot({ clip: { x: Math.floor(box.x + box.width - 20), y: Math.floor(box.y + box.height - 2), width: 1, height: 4 } }));
			const next = png.data.subarray(8, 11);
			expect([0, 4].some((i) => !png.data.subarray(i, i + 3).equals(next))).toBe(true);
		}
	} finally {
		await browser.close();
	}
}, 60000);
