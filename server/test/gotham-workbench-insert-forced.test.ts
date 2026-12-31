import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("drag insertion marker stays visible in forced colors", async () => {
	const root = `${import.meta.dir}/../..`;
	const blueprint = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const reorder = await Bun.file(`${root}/web/gotham/workbench-reorder.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${gotham}${reorder}</style></head><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-cards"><button type="button" class="gx-wb-card gx-insert-before">Before</button><button type="button" class="gx-wb-card gx-insert-after">After</button><button type="button" class="gx-wb-card">Plain</button></div></div></body></html>`);
		const marker = (selector: string) => page.evaluate((target) => { const style = getComputedStyle(document.querySelector(target) as Element, "::before"); return { content: style.content, height: style.height, background: style.backgroundColor, border: style.borderTopWidth, color: style.borderTopColor }; }, selector);
		await page.emulateMedia({ forcedColors: "active" });
		const before = await marker(".gx-insert-before");
		expect(before.content).not.toBe("none");
		expect(before.height).toBe("2px");
		expect(before.border).toBe("2px");
		expect(before.color).not.toBe(before.background);
		const after = await marker(".gx-insert-after");
		expect(after.border).toBe("2px");
		await page.emulateMedia({ forcedColors: "none" });
		const normal = await marker(".gx-insert-before");
		expect(normal.background).toBe("rgb(76, 144, 240)");
		expect(normal.border).toBe("0px");
		expect(await page.evaluate(() => getComputedStyle(document.querySelector(".gx-wb-card:not([class*=insert])") as Element, "::before").content)).toBe("none");
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}${gotham}${reorder}</style></head><body class="bp6-dark"><ul class="bp6-menu bp6-dark"><li><a class="bp6-menu-item" role="menuitem"><span class="gx-wb-diamond" style="background:#2d72d2;width:10px;height:10px"></span>Triage</a></li><li><a class="bp6-menu-item" role="menuitem"><span class="gx-wb-diamond" style="background:#ac2f33;width:10px;height:10px"></span>Review</a></li></ul></body></html>`);
		const dot = (index: number) => page.locator(".gx-wb-diamond").nth(index).evaluate((node) => { const style = getComputedStyle(node); return `${style.backgroundColor}|${style.forcedColorAdjust}`; });
		await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
		expect(await dot(0)).toBe("rgb(45, 114, 210)|none");
		expect(await dot(1)).toBe("rgb(172, 47, 51)|none");
	} finally {
		await browser.close();
	}
});
