import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { chromium } from "playwright";

const css = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

test("stores aside row focus paints inside the scrollable pane edges", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu"] });
	try {
		const page = await browser.newPage({ viewport: { width: 500, height: 300 }, deviceScaleFactor: 1 });
		const rows = Array.from(
			{ length: 8 },
			(_, index) => `<button type="button" class="bp6-button bp6-minimal gx-plain gx-lx-store-row"><span class="bp6-button-text"><span class="gx-lx-store-name">Lisbon ${index}</span><small class="gx-lx-store-id">#${index}</small><span class="gx-lx-spacer"></span></span></button>`,
		).join("");
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await css).join("\n")}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-lx-side" style="height:200px"><div class="gx-lx-side-head">Stores</div><div class="gx-lx-stores">${rows}</div></div></body></html>`);
		await page.keyboard.press("Tab");
		const row = page.locator(".gx-lx-store-row").first();
		expect(await row.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		const bounds = await row.boundingBox();
		if (!bounds) throw new Error("Store row is not visible");
		const image = PNG.sync.read(await page.screenshot());
		const pixel = (x: number, y: number) => {
			const offset = (Math.floor(y) * image.width + Math.floor(x)) * 4;
			return [...image.data.subarray(offset, offset + 3)];
		};
		for (const [x, y] of [
			[bounds.x + bounds.width / 2, bounds.y + 1],
			[bounds.x + 1, bounds.y + bounds.height / 2],
			[bounds.x + bounds.width - 1, bounds.y + bounds.height / 2],
			[bounds.x + bounds.width / 2, bounds.y + bounds.height - 1],
		]) {
			expect(pixel(x, y)).toEqual([138, 187, 255]);
		}
	} finally {
		await browser.close();
	}
});
