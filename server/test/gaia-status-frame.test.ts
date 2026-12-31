import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia status controls stay reachable at narrow width", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const frame = await Bun.file(join(root, "web/gotham/gaia-frame.css")).text();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>*{box-sizing:border-box}body{margin:0}</style><style>${css}\n${frame}</style><div class="gx-gaia" style="height:100dvh"><main class="gx-gaia-body"></main><footer class="gx-status"><span class="gx-status-cell">Map health <span class="gx-status-ok">Connected</span></span><span class="gx-status-cell gx-scale">20 km</span><span class="gx-status-cell">True</span><span class="gx-status-cell">Lat/Lon</span><span class="gx-bar-spacer"></span><button class="gx-status-icon">Tracks</button><button class="gx-status-icon">Objects</button><button class="gx-status-icon">Timeline</button></footer></div></body></html>`);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		const status = page.locator(".gx-status");
		expect((await status.boundingBox())?.width).toBe(320);
		expect(await status.evaluate((element: HTMLElement) => getComputedStyle(element).overflowX)).toBe("auto");
		for (const name of ["Tracks", "Objects", "Timeline"]) {
			await page.keyboard.press("Tab");
			const button = page.getByRole("button", { name, exact: true });
			expect(await button.evaluate((element: HTMLElement) => document.activeElement === element)).toBe(true);
			await button.click({ trial: true, timeout: 5000 });
		}
		expect(await status.evaluate((element: HTMLElement) => element.scrollLeft)).toBeGreaterThan(0);
		await status.evaluate((element: HTMLElement) => { element.scrollLeft = 0; });
		expect(await status.evaluate((element: HTMLElement) => element.scrollLeft)).toBe(0);
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect(await status.evaluate((element: HTMLElement) => getComputedStyle(element).overflowX)).toBe("visible");
	} finally {
		await browser.close();
	}
});
