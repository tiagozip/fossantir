import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains long unbroken annotation quotes within their note cards", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const css = (
			await Promise.all(
				[
					"../../node_modules/@blueprintjs/core/lib/css/blueprint.css",
					"../../web/gotham/gotham.css",
					"../../web/gotham/browser.css",
				].map((path) => Bun.file(new URL(path, import.meta.url)).text()),
			)
		).join("\n");
		const quote = `annotation-${"x".repeat(140)}`;
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-br-note" style="width:178px"><button class="bp6-button bp6-minimal gx-br-quote"><span class="bp6-button-text">${quote}</span></button></div></body></html>`);
		const widths = await page.locator(".gx-br-quote").evaluate((el) => {
			const note = el.closest(".gx-br-note");
			if (!note) throw new Error("Missing note card");
			return {
				quoteClient: el.clientWidth,
				quoteScroll: el.scrollWidth,
				noteClient: note.clientWidth,
				noteScroll: note.scrollWidth,
			};
		});
		expect(widths.quoteScroll).toBe(widths.quoteClient);
		expect(widths.noteScroll).toBe(widths.noteClient);
		expect(await page.locator(".gx-br-quote").textContent()).toBe(quote);
	} finally {
		await browser.close();
	}
});
