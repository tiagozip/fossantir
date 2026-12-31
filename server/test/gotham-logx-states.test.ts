import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = new URL("../../web/gotham/logx.css", import.meta.url);

test("a hovered store row keeps its selection highlight", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark">
				<button class="bp6-button bp6-minimal gx-plain gx-lx-store-row gx-lx-store-row-active">Selected store</button>
				<button class="bp6-button bp6-minimal gx-plain gx-lx-store-row">Other store</button>
			</body></html>
		`);
		await page.addStyleTag({ content: `:root { --gx-bg-hover: #383e47; }\n${await Bun.file(styles).text()}\nbutton { transition: none !important; }` });
		const selected = page.getByRole("button", { name: "Selected store" });
		const other = page.getByRole("button", { name: "Other store" });
		const background = (element: Element) => getComputedStyle(element).backgroundColor;

		const highlight = await selected.evaluate(background);
		expect(highlight).toBe("rgba(45, 114, 210, 0.25)");
		await selected.hover();
		expect(await selected.evaluate(background)).toBe(highlight);
		await other.hover();
		expect(await other.evaluate(background)).toBe("rgb(56, 62, 71)");
	} finally {
		await browser.close();
	}
});

test("the active low stock filter remains visibly selected on hover", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark"><div class="gx-lx gx-wb">
				<div class="gx-wb-toolbar">
					<button class="bp6-button bp6-minimal gx-wb-btn gx-bordered">Inactive</button>
					<button class="bp6-button bp6-minimal gx-wb-btn gx-bordered gx-on" aria-pressed="true">Active</button>
				</div>
			</div></body></html>
		`);
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const shared = await Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${shared}\n${await Bun.file(styles).text()}\nbutton { transition: none !important; }` });
		const inactive = page.getByRole("button", { name: "Inactive", exact: true });
		const active = page.getByRole("button", { name: "Active", exact: true });
		const state = (element: Element) => ({ background: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderTopColor });

		const selected = await active.evaluate(state);
		expect(selected.background).not.toBe((await inactive.evaluate(state)).background);
		expect(selected.border).not.toBe((await inactive.evaluate(state)).border);
		await active.hover();
		expect(await active.evaluate(state)).toEqual(selected);
	} finally {
		await browser.close();
	}
});

test("a selected transit marker gains a blue ring", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark"><svg>
				<g class="gx-lx-transit"><circle id="plain" r="5" /></g>
				<g class="gx-lx-transit gx-lx-transit-on"><circle id="chosen" r="7" /></g>
			</svg></body></html>
		`);
		await page.addStyleTag({ content: await Bun.file(styles).text() });
		const stroke = (id: string) => page.locator(`#${id}`).evaluate((el) => ({ color: getComputedStyle(el).stroke, width: getComputedStyle(el).strokeWidth }));
		expect(await stroke("plain")).toEqual({ color: "rgb(17, 20, 24)", width: "2px" });
		expect(await stroke("chosen")).toEqual({ color: "rgb(76, 144, 240)", width: "3px" });
	} finally {
		await browser.close();
	}
});
