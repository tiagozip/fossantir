import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { captureGaiaStates } from "../../scripts/apps/capture-gaia-states";

test("state capture rejects blank, expanded, unregistered and uncalibrated views", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
		await page.setContent("<!doctype html><html><body></body></html>");
		await expect(captureGaiaStates(page)).rejects.toThrow("Missing visible Additional properties");
		const font = await Bun.file("bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2").arrayBuffer();
		const url = `data:font/woff2;base64,${Buffer.from(font).toString("base64")}`;
		await page.setContent(`<!doctype html><html><head><style>@font-face{font-family:source-sans-pro;src:url(${url})}button{position:absolute;font:10px source-sans-pro;box-sizing:border-box;width:265px;padding:0;border:0;left:1642px;height:34px}</style></head><body><button aria-expanded="false" style="left:1644px;top:483px;height:24px">Additional properties</button><button aria-expanded="false" style="top:519px">Enhancements</button><button aria-expanded="false" style="top:554px">Appearance</button></body></html>`);
		await page.evaluate(() => document.fonts.load("10px source-sans-pro"));
		const capture = await captureGaiaStates(page);
		expect(capture.png.byteLength).toBeGreaterThan(0);
		expect(capture.metadata.controls).toHaveLength(3);
		const appearance = page.getByRole("button", { name: "Appearance", exact: true });
		await appearance.evaluate(element => { element.style.opacity = "0"; });
		await expect(captureGaiaStates(page)).rejects.toThrow("must be opaque and unobscured");
		await appearance.evaluate(element => { element.style.opacity = "1"; });
		await page.evaluate(() => { const overlay = document.createElement("div"); overlay.id = "cover"; overlay.style.cssText = "position:fixed;inset:0;background:black;z-index:999"; document.body.append(overlay); });
		await expect(captureGaiaStates(page)).rejects.toThrow("must be opaque and unobscured");
		await page.locator("#cover").evaluate(element => element.remove());
		await appearance.evaluate(element => { element.style.fontFamily = "monospace, source-sans-pro"; });
		await expect(captureGaiaStates(page)).rejects.toThrow("requires loaded Source Sans");
		await appearance.evaluate(element => { element.style.fontFamily = "source-sans-pro"; element.style.transform = "scale(1)"; });
		await expect(captureGaiaStates(page)).rejects.toThrow("requires untransformed controls");
		await appearance.evaluate(element => { element.style.transform = "none"; });
		await appearance.evaluate(element => element.setAttribute("aria-expanded", "true"));
		await expect(captureGaiaStates(page)).rejects.toThrow("Appearance must be collapsed");
		await appearance.evaluate(element => { element.setAttribute("aria-expanded", "false"); element.style.top = "555px"; });
		await expect(captureGaiaStates(page)).rejects.toThrow("Appearance does not match");
		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(captureGaiaStates(page)).rejects.toThrow("1920 × 1080 at DPR 1");
	} finally {
		await browser.close();
	}
}, 240_000);
