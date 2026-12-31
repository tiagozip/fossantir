import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = Promise.all([
	Bun.file(require.resolve("@blueprintjs/core/lib/css/blueprint.css")).text(),
	Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text(),
	Bun.file(new URL("../../web/gotham/logx.css", import.meta.url)).text(),
]);

test("active LogX controls remain distinct in forced colors", async () => {
	const browser = await chromium.launch({ args: ["--disable-gpu"] });
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active" });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${(await styles).join("\n")}</style></head><body class="bp6-dark"><div class="gx-lx gx-wb"><div class="gx-wb-toolbar"><button class="bp6-button bp6-minimal gx-wb-btn gx-bordered" aria-pressed="false">Low stock</button><button class="bp6-button bp6-minimal gx-wb-btn gx-bordered gx-on" aria-pressed="true">Low stock</button><div class="bp6-button-group gx-wb-view"><button class="bp6-button" aria-pressed="false">Board</button><button class="bp6-button bp6-intent-primary" aria-pressed="true">Stock</button></div></div><div class="gx-lx-steps"><button class="bp6-button bp6-small">Ordered</button><button class="bp6-button bp6-small bp6-intent-primary" aria-current="step">Delivered</button></div></div></body></html>`);
		for (const selector of [".gx-wb-btn[aria-pressed=true]", ".gx-wb-view [aria-pressed=true]", ".gx-lx-steps [aria-current=step]"]) {
			const control = page.locator(selector);
			await page.mouse.click(1000, 600);
			const active = await control.evaluate((element) => getComputedStyle(element).outlineStyle);
			expect(active).toBe("solid");
			const resting = await control.screenshot();
			await control.focus();
			await page.keyboard.press("Tab");
			await page.keyboard.press("Shift+Tab");
			expect(await control.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
			expect((await control.screenshot()).equals(resting)).toBe(false);
			await page.mouse.click(1000, 600);
		}
		expect(await page.locator(".gx-wb-view [aria-pressed=false]").evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
		expect(await page.locator(".gx-lx-steps button:not([aria-current])").evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
	} finally {
		await browser.close();
	}
});
