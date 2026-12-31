import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("fits long object titles into a full-width row and preserves ellipsis", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const blueprint = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const shell = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
		const css = await Bun.file(new URL("../../web/gotham/browser.css", import.meta.url)).text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${shell}${css}</style></head><body class="bp6-dark"><div class="gx-br-grid gx-br-grid-wide" style="width:300px"><button class="bp6-button bp6-small bp6-minimal gx-br-objlink"><svg class="gx-icon" width="16" height="16"></svg><span class="bp6-button-text">A very long linked object title that must stay inside its available row without spilling over adjacent content</span></button></div></body></html>`);
		const values = await page.locator(".gx-br-objlink").evaluate((el) => {
			const icon = el.querySelector("svg");
			const text = el.querySelector<HTMLElement>(".bp6-button-text");
			const grid = el.parentElement;
			if (!icon || !text || !grid) throw new Error("Missing button content");
			return {
				columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
				rowHeight: el.getBoundingClientRect().height,
				gap: text.getBoundingClientRect().left - icon.getBoundingClientRect().right,
				display: getComputedStyle(text).display,
				color: getComputedStyle(text).color,
				overflow: text.scrollWidth > text.clientWidth,
				ellipsis: getComputedStyle(text).textOverflow,
				within: text.getBoundingClientRect().right <= el.getBoundingClientRect().right,
			};
		});
		expect(values).toEqual({ columns: 1, rowHeight: 22, gap: 4, display: "block", color: "rgb(145, 167, 200)", overflow: true, ellipsis: "ellipsis", within: true });
	} finally {
		await browser.close();
	}
});
