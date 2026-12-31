import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a selected detection retains its highlight while hovered", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><button class="bp6-button bp6-minimal gx-mv-box gx-mv-box-active" style="position:relative; width:80px; height:80px; color:rgb(76, 144, 240)">Selected</button><button class="bp6-button bp6-minimal gx-mv-box gx-mv-box-rejected" style="position:relative; width:80px; height:80px; color:rgb(76, 144, 240)">Dismissed</button><button class="bp6-button bp6-minimal gx-mv-thumb gx-on">Image</button><div class="gx-mv-card gx-on"><button class="bp6-button bp6-minimal gx-mv-card-head">Card</button></div></body></html>`);
		const blueprint = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const styles = await Bun.file(new URL("../../web/gotham/maverick.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${blueprint}\n${styles}\nbutton { transition: none !important; }` });
		const button = page.getByRole("button", { name: "Selected" });
		const highlight = (el: Element) => ({ width: getComputedStyle(el).borderTopWidth, background: getComputedStyle(el).backgroundColor, outline: getComputedStyle(el).outlineWidth });
		const selected = await button.evaluate(highlight);
		expect(selected.width).toBe("3px");
		expect(selected.outline).toBe("1px");
		await button.hover();
		expect(await button.evaluate(highlight)).toEqual(selected);
		const dismissed = page.getByRole("button", { name: "Dismissed" });
		const borderStyle = (el: Element) => getComputedStyle(el).borderTopStyle;
		expect(await dismissed.evaluate(borderStyle)).toBe("dashed");
		await dismissed.hover();
		expect(await dismissed.evaluate(borderStyle)).toBe("dashed");
		const image = page.getByRole("button", { name: "Image", exact: true });
		const borderColor = (el: Element) => getComputedStyle(el).borderTopColor;
		const selectedColor = await image.evaluate(borderColor);
		expect(selectedColor).toBe("rgb(76, 144, 240)");
		await image.hover();
		expect(await image.evaluate(borderColor)).toBe(selectedColor);
		const card = page.getByRole("button", { name: "Card", exact: true });
		const cardBorder = await card.locator("..").evaluate(borderColor);
		expect(cardBorder).toBe("rgb(200, 118, 25)");
		await card.hover();
		expect(await card.locator("..").evaluate(borderColor)).toBe(cardBorder);
	} finally {
		await browser.close();
	}
});
