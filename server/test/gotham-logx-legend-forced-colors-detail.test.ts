import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

test("map legend swatches remain visible in forced light and dark colors", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu"] });
	try {
		const page = await browser.newPage({ viewport: { width: 500, height: 240 }, deviceScaleFactor: 1 });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await styles).join("\n")}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-lx-map" style="height:220px"><div class="gx-lx-legend"><span><i class="gx-lx-dot-store"></i>Store</span><span><i class="gx-lx-dot-low"></i>Store with low stock</span><span><i class="gx-lx-dot-transit"></i>In transit</span></div></div></body></html>`);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			for (const swatch of await page.locator(".gx-lx-legend i").all()) {
				const [dot, legend] = await Promise.all([
					swatch.evaluate((element) => getComputedStyle(element).backgroundColor),
					page.locator(".gx-lx-legend").evaluate((element) => getComputedStyle(element).backgroundColor),
				]);
				expect(dot).not.toBe(legend);
			}
		}
	} finally {
		await browser.close();
	}
});
