import { afterAll, beforeAll, expect, test } from "bun:test";
import pixelmatch from "pixelmatch";
import { type Browser, chromium } from "playwright";
import { PNG } from "pngjs";

const blueprintCss = new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url);
const gothamCss = new URL("../../web/gotham/gotham.css", import.meta.url);
let browser: Browser;
let styles = "";

beforeAll(async () => {
	const [blueprint, gotham] = await Promise.all([Bun.file(blueprintCss).text(), Bun.file(gothamCss).text()]);
	styles = `${blueprint}\n${gotham}`;
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
}, 120_000);

test.each([["none", "dark"], ["active", "light"], ["active", "dark"]] as const)("recent activity indicator remains visible with %s colors and %s scheme", async (forcedColors, colorScheme) => {
	const page = await browser.newPage();
	try {
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-shell"><header class="gx-bar"><button class="bp6-button bp6-minimal gx-bar-menu gx-bar-icon gx-has-dot" aria-label="Recent activity" type="button"><svg width="16" height="16"></svg></button></header></div></body></html>`);
		await page.addStyleTag({ content: styles });
		const trigger = page.getByRole("button", { name: "Recent activity" });
		await page.emulateMedia({ forcedColors, colorScheme });
		for (const state of ["idle", "hover", "focus"] as const) {
			await page.mouse.move(600, 400);
			await trigger.blur();
			if (state === "hover") await trigger.hover();
			if (state === "focus") await trigger.focus();
			await trigger.evaluate((element) => element.classList.add("gx-has-dot"));
			const withDot = PNG.sync.read(await trigger.screenshot());
			await trigger.evaluate((element) => element.classList.remove("gx-has-dot"));
			const withoutDot = PNG.sync.read(await trigger.screenshot());
			expect(pixelmatch(withDot.data, withoutDot.data, null, withDot.width, withDot.height, { threshold: 0.1 })).toBeGreaterThan(0);
		}
	} finally {
		await page.close();
	}
});
