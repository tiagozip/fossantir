import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Workbench card and checklist marker transitions stop under reduced motion", async () => {
	const root = `${import.meta.dir}/../../web/gotham`;
	const css = `${await Bun.file(`${root}/gotham.css`).text()}\n${await Bun.file(`${root}/workbench-portal.css`).text()}`;
	const browser = await chromium.launch();
	try {
		const measure = async (reducedMotion: "reduce" | "no-preference") => {
			const page = await browser.newPage();
			await page.emulateMedia({ reducedMotion });
			await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css}</style></head><body class="bp6-dark"><div class="gx-wb"><button class="gx-wb-card">Card</button><button class="gx-wb-req"><span class="gx-wb-dot"></span></button></div></body></html>`);
			const result = await page.evaluate(() => {
				const duration = (selector: string) => getComputedStyle(document.querySelector(selector) as Element).transitionDuration;
				return { card: duration(".gx-wb-card"), dot: duration(".gx-wb-dot") };
			});
			await page.close();
			return result;
		};
		expect(await measure("no-preference")).toEqual({ card: "0.12s, 0.12s", dot: "0.15s" });
		expect(await measure("reduce")).toEqual({ card: "0s", dot: "0s" });
	} finally {
		await browser.close();
	}
});
