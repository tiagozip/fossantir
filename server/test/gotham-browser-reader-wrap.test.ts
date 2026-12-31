import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("wraps long unbroken document text inside a narrow reader card", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const css = await Bun.file(new URL("../../web/gotham/browser.css", import.meta.url)).text();
		const url = `https://example.com/${"a".repeat(130)}`;
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-br-card" style="width:178px"><div class="gx-br-body"><span>${url}</span></div></div></body></html>`);
		const body = page.locator(".gx-br-body");
		const widths = await body.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth }));
		expect(widths.client).toBe(178);
		expect(widths.scroll).toBe(widths.client);
		expect(await body.textContent()).toBe(url);
	} finally {
		await browser.close();
	}
});
