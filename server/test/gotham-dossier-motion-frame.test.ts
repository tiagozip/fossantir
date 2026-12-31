import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("mention chips drop their hover transition under reduced motion", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ colorScheme: "dark" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><section class="gx-ds-doc"><span class="gx-ds-chip" role="link" tabindex="0"><span class="gx-ds-chip-label">Example</span></span></section></body></html>');
		await page.addStyleTag({ content: css });
		const duration = () => page.locator(".gx-ds-chip").evaluate((element) => getComputedStyle(element).transitionDuration);
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await duration()).toBe("0.12s");
		await page.emulateMedia({ reducedMotion: "reduce" });
		expect(await duration()).toBe("0s");
	} finally {
		await browser.close();
	}
}, 120_000);
