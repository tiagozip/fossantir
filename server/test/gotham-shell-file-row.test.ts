import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keeps file names readable beside long Compass paths", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark">
			<div class="gx-file-list" style="width:320px"><ul class="bp6-menu"><li>
				<a class="bp6-menu-item"><span class="bp6-menu-item-icon"><svg width="16" height="16"></svg></span>
				<div class="bp6-text-overflow-ellipsis bp6-fill">Harbor review</div>
				<span class="bp6-menu-item-label">/Home/Projects/Regional operations/Quarterly analysis/Supporting documents</span></a>
			</li></ul></div>
		</body></html>`);
		const root = new URL("../../", import.meta.url);
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		const row = await page.locator(".bp6-menu-item").evaluate((item) => {
			const title = item.querySelector(".bp6-fill") as HTMLElement;
			const path = item.querySelector(".bp6-menu-item-label") as HTMLElement;
			return {
				width: item.getBoundingClientRect().width,
				titleWidth: title.getBoundingClientRect().width,
				pathWidth: path.getBoundingClientRect().width,
				pathScroll: path.scrollWidth,
				overflow: getComputedStyle(path).textOverflow,
			};
		});
		expect(row.titleWidth).toBeGreaterThan(90);
		expect(row.pathWidth).toBeLessThanOrEqual(row.width * 0.45);
		expect(row.pathScroll).toBeGreaterThan(row.pathWidth);
		expect(row.overflow).toBe("ellipsis");
	} finally {
		await browser.close();
	}
});
