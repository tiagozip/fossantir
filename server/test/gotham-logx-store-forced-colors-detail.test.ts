import { expect, test } from "bun:test";
import { PNG } from "pngjs";
import { chromium } from "playwright";

const css = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

test("the selected Stores row retains a visible marker in forced colors", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu", "--single-process", "--no-zygote"] });
	try {
		const page = await browser.newPage({ viewport: { width: 500, height: 300 }, deviceScaleFactor: 1, forcedColors: "active" });
		const rows = [false, true, false].map((selected) => `<button type="button" class="bp6-button bp6-minimal gx-plain gx-lx-store-row${selected ? " gx-lx-store-row-active" : ""}" aria-pressed="${selected}"><span class="bp6-button-text"><span class="gx-lx-store-name">Lisbon</span></span></button>`).join("");
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await css).join("\n")}</style></head><body class="bp6-dark" style="margin:0"><div class="gx-lx-side"><div class="gx-lx-stores">${rows}</div></div></body></html>`);
		const buttons = page.getByRole("button");
		const selected = buttons.nth(1);
		await selected.click();
		const beforeFocus = PNG.sync.read(await page.screenshot());
		const bounds = await selected.boundingBox();
		const other = await buttons.first().boundingBox();
		if (!bounds || !other) throw new Error("Store rows are not visible");
		const pixel = (image: PNG, x: number, y: number) => {
			const offset = (Math.floor(y) * image.width + Math.floor(x)) * 4;
			return [...image.data.subarray(offset, offset + 3)];
		};
		const x = bounds.x + 1;
		const y = bounds.y + bounds.height / 2;
		const plain = pixel(beforeFocus, x, other.y + other.height / 2);
		expect(pixel(beforeFocus, x, y)).not.toEqual(plain);
		await page.keyboard.press("Tab");
		expect(await buttons.last().evaluate((row) => row.matches(":focus-visible"))).toBe(true);
		const image = PNG.sync.read(await page.screenshot());
		expect(pixel(image, x, y)).not.toEqual(plain);
	} finally {
		await browser.close();
	}
});
