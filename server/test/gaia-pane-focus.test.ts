import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("keyboard focus exposes narrow Gaia pane controls covered by Selection", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const frame = await Bun.file(join(root, "web/gotham/gaia-frame.css")).text();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>*{box-sizing:border-box}body{margin:0}.fixture{height:calc(100dvh - 32px)}.layer-control{margin:40px 0 0 100px}</style><style>${css}\n${frame}</style><header class="gx-bar"></header><main class="fixture"><div class="gx-gaia"><div class="gx-gaia-body"><aside class="gx-left"><button class="layer-control">Layer settings</button></aside><section class="gx-map-area"><div class="gx-map"><div class="gx-float-col"><button class="gx-float-btn">Basemap</button></div></div></section><aside class="gx-sel"><header class="gx-sel-head">Selection</header><div class="gx-sel-scroll"><button>Selected object</button></div></aside></div><footer class="gx-status"></footer></div></main></body></html>`);
		await page.keyboard.press("Tab");
		expect(await page.getByRole("button", { name: "Layer settings" }).evaluate((element: HTMLElement) => {
			const box = element.getBoundingClientRect();
			return document.activeElement === element && element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
		})).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.getByRole("button", { name: "Basemap", exact: true }).evaluate((element: HTMLElement) => {
			const box = element.getBoundingClientRect();
			return document.activeElement === element && element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
		})).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.getByRole("button", { name: "Selected object", exact: true }).evaluate((element: HTMLElement) => {
			const box = element.getBoundingClientRect();
			return document.activeElement === element && element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
		})).toBe(true);
		await page.locator(".gx-left").evaluate((element: HTMLElement) => element.remove());
		await page.getByRole("button", { name: "Basemap", exact: true }).click();
		expect(await page.getByRole("button", { name: "Selected object", exact: true }).evaluate((element: HTMLElement) => {
			const box = element.getBoundingClientRect();
			return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
		})).toBe(true);
	} finally {
		await browser.close();
	}
});
