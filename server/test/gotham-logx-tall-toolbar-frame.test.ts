import { expect, test } from "bun:test";
import { chromium } from "playwright";

const css = async (path: string) =>
	Bun.file(new URL(`../../${path}`, import.meta.url)).text();

test("long selected filters cannot collapse the LogX body above the short-frame breakpoint", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 401 } });
		const selection = "Distribution center and regional logistics hub ".repeat(5);
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark" style="margin:0">
				<div style="height:32px"></div>
				<div class="gx-lx gx-wb" style="height:369px">
					<div class="gx-wb-toolbar">
						<div class="gx-wb-search bp6-input-group"><input class="bp6-input" aria-label="Search shipments"></div>
						<span class="gx-wb-label">Store</span><button class="bp6-button gx-wb-drop">${selection}</button>
						<span class="gx-wb-label">Category</span><button class="bp6-button gx-wb-drop">${selection}</button>
						<div class="bp6-button-group"><button class="bp6-button">Board</button><button class="bp6-button">Stock</button><button class="bp6-button">Map</button></div>
					</div>
					<div class="gx-lx-kpis">${["On-time delivery", "Open orders", "In transit", "Low stock lines", "Stores"].map((name) => `<span class="gx-lx-kpi">${name}<strong>100</strong></span>`).join("")}</div>
					<div class="gx-wb-body"><main class="gx-lx-main">Main</main><aside class="gx-lx-side">Stores</aside></div>
				</div>
			</body></html>
		`);
		for (const path of [
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/logx.css",
		]) {
			await page.addStyleTag({ content: await css(path) });
		}
		const app = page.locator(".gx-lx");
		const body = page.locator(".gx-wb-body");
		expect((await page.locator(".gx-wb-toolbar").boundingBox())?.height).toBeGreaterThan(250);
		expect((await body.boundingBox())?.height).toBeGreaterThanOrEqual(120);
		expect(await app.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		await page.locator(".gx-lx-side").scrollIntoViewIfNeeded();
		expect(await page.locator(".gx-lx-side").isVisible()).toBe(true);
		await page.setViewportSize({ width: 1920, height: 1080 });
		await page.locator(".gx-wb-drop").nth(0).evaluate((element) => {
			element.textContent = "All stores";
		});
		await page.locator(".gx-wb-drop").nth(1).evaluate((element) => {
			element.textContent = "All categories";
		});
		expect((await page.locator(".gx-wb-toolbar").boundingBox())?.height).toBe(44);
		expect((await body.boundingBox())?.height).toBeGreaterThan(120);
	} finally {
		await browser.close();
	}
}, 240_000);
