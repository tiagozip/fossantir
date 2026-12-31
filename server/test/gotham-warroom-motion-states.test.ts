import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const warroom = await Bun.file(new URL("web/gotham/warroom.css", root)).text();

test("row feedback preserves its hover and focus colors without animation under reduced motion", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ reducedMotion: "reduce" });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark" style="--gx-bg-hover: rgb(32, 48, 64)"><button class="gx-wr-facet">Room</button><div tabindex="0" class="gx-wr-object">Linked object</div><ol class="gx-wr-log"><li tabindex="0">Update</li></ol></body></html>`);
		await page.addStyleTag({ content: warroom });
		for (const selector of [".gx-wr-facet", ".gx-wr-object", ".gx-wr-log li"]) {
			const row = page.locator(selector);
			await row.hover();
			expect(await row.evaluate((element) => getComputedStyle(element).transitionProperty)).toBe("none");
			expect(await row.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 48, 64)");
		}
		await page.mouse.move(1000, 600);
		for (const selector of [".gx-wr-object", ".gx-wr-log li"]) {
			const row = page.locator(selector);
			await row.focus();
			expect(await row.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 48, 64)");
		}
		await page.emulateMedia({ reducedMotion: "no-preference" });
		for (const selector of [".gx-wr-facet", ".gx-wr-object", ".gx-wr-log li"]) {
			expect(await page.locator(selector).evaluate((element) => getComputedStyle(element).transition)).toContain("background-color 0.12s");
		}
	} finally {
		await browser.close();
	}
});
