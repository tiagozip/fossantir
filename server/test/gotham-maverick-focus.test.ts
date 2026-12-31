import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("keyboard focus remains visible on a selected image box", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><button class="bp6-button bp6-minimal gx-plain gx-mv-box gx-mv-box-active" style="position:relative;width:80px;height:80px;color:#4c90f0">Box</button><button class="bp6-button bp6-minimal gx-plain gx-mv-thumb gx-on">Image</button><div class="gx-mv-card gx-on"><button class="bp6-button bp6-minimal gx-plain gx-mv-card-head">Card</button></div></body></html>`);
		for (const file of ["../../node_modules/@blueprintjs/core/lib/css/blueprint.css", "../../web/gotham/gotham.css", "../../web/gotham/maverick.css"]) {
			await page.addStyleTag({ content: await Bun.file(new URL(file, import.meta.url)).text() });
		}
		const button = page.getByRole("button", { name: "Box" });
		const outline = (el: Element) => ({ color: getComputedStyle(el).outlineColor, width: getComputedStyle(el).outlineWidth });
		const rest = await button.evaluate(outline);
		await page.keyboard.press("Tab");
		expect(await button.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
		const focused = await button.evaluate(outline);
		expect(focused.width).toBe("2px");
		expect(focused.color).not.toBe(rest.color);
		for (const name of ["Image", "Card"]) {
			await page.keyboard.press("Tab");
			const next = page.getByRole("button", { name, exact: true });
			expect(await next.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
			expect(await next.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
			expect((await next.evaluate(outline)).width).toBe("2px");
		}
	} finally {
		await browser.close();
	}
});
