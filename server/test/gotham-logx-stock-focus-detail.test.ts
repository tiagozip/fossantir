import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { chromium } from "playwright";

const css = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

test("stock row focus paints inside the sticky header and scroll edges", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu"] });
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 400 }, deviceScaleFactor: 1 });
		const rows = Array.from({ length: 12 }, () => '<tr tabindex="0"><td>Lisbon</td><td>Backpack</td><td>12</td></tr>').join("");
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await css).join("\n")}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-lx-table" style="height:200px"><table class="bp6-html-table bp6-compact bp6-html-table-striped bp6-interactive"><thead><tr><th>Store</th><th>Product</th><th>On hand</th></tr></thead><tbody>${rows}</tbody></table></div></body></html>`);
		await page.keyboard.press("Tab");
		const row = page.locator("tbody tr").first();
		expect(await row.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		const bounds = await row.boundingBox();
		if (!bounds) throw new Error("Stock row is not visible");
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
