import { expect, test } from "bun:test";
import { chromium } from "playwright";

const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();

test("completed requirement edges retain the green interior and system-color fallback", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><button class="gx-wb-req gx-on"><span class="gx-wb-dot"></span>Review records</button></body></html>`);
		const marker = page.locator(".gx-wb-dot");
		const paint = () => marker.evaluate((el) => {
			const style = getComputedStyle(el, "::after");
			return { fill: style.backgroundColor, edge: style.boxShadow, width: style.width, height: style.height };
		});
		const normal = await paint();
		expect(normal).toEqual({ fill: "rgb(114, 202, 155)", edge: "rgb(170, 223, 195) 0px 0px 0px 1px inset", width: "8px", height: "6px" });
		await page.emulateMedia({ contrast: "more" });
		expect(await paint()).toEqual(normal);
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await paint();
		expect(forced.edge).toBe("none");
		expect(forced.fill).not.toBe(normal.fill);
		await page.emulateMedia({ forcedColors: "none", contrast: "no-preference" });
		expect(await paint()).toEqual(normal);
	} finally {
		await browser.close();
	}
});

test("higher contrast distinguishes unchecked requirement borders without changing ordinary or forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent(`<html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><button class="gx-wb-req"><span class="gx-wb-dot"></span>Review permit</button><button class="gx-wb-req gx-on"><span class="gx-wb-dot"></span>Review records</button></body></html>`);
		const dots = page.locator(".gx-wb-dot");
		const colors = () => dots.evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopColor));
		await page.emulateMedia({ contrast: "no-preference", forcedColors: "none" });
		expect(await colors()).toEqual(["rgb(75, 89, 35)", "rgba(0, 0, 0, 0)"]);
		await page.emulateMedia({ contrast: "more" });
		expect(await colors()).toEqual(["rgb(140, 145, 152)", "rgba(0, 0, 0, 0)"]);
		await page.emulateMedia({ contrast: "no-preference", forcedColors: "active" });
		const forced = await colors();
		await page.emulateMedia({ contrast: "more", forcedColors: "active" });
		expect(await colors()).toEqual(forced);
	} finally {
		await browser.close();
	}
});
