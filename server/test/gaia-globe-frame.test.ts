import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia globe panes preserve narrow map and panel switch access", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const frame = await Bun.file(join(root, "web/gotham/gaia-frame.css")).text();
		for (const pane of ["gx-left", "gx-fp", "gx-bp"]) {
			await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>*{box-sizing:border-box}body{margin:0}.fixture{height:calc(100dvh - 32px)}</style><style>${css}\n${frame}</style><header class="gx-bar"></header><main class="fixture"><div class="gx-gaia"><div class="gx-gaia-body"><nav class="gx-side-rail"><button class="gx-side-btn">Layers</button><button class="gx-side-btn">Filters</button><button class="gx-side-btn">Board</button></nav><aside class="${pane}"><button>Pane action</button></aside><section class="gx-map-area"><div class="gx-map"></div></section></div><footer class="gx-status"></footer></div></main></body></html>`);
			expect((await page.locator(".gx-map-area").boundingBox())?.width).toBeGreaterThan(0);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
			for (const name of ["Layers", "Filters", "Board", "Pane action"]) await page.getByRole("button", { name, exact: true }).click({ trial: true, timeout: 5000 });
			await page.setViewportSize({ width: 1920, height: 1080 });
			const widths = { "gx-left": 328, "gx-fp": 240, "gx-bp": 320 };
			expect((await page.locator(`.${pane}`).boundingBox())?.width).toBe(widths[pane as keyof typeof widths]);
			await page.setViewportSize({ width: 320, height: 480 });
		}
	} finally {
		await browser.close();
	}
});
