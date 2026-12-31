import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("insert loading indicator uses system ink in forced colors", async () => {
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/dossier.css`).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ colorScheme: "dark", forcedColors: "active" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-ds-insert"><svg class="bp6-spinner"><path class="bp6-spinner-head" /><path class="bp6-spinner-track" /><path style="stroke: CanvasText" /></svg></div></body></html>');
		await page.addStyleTag({ content: css });
		const ink = () => page.locator("path").evaluateAll((paths) => paths.map((path) => {
			const style = getComputedStyle(path);
			return [style.stroke, style.strokeOpacity];
		}));
		for (const colorScheme of ["dark", "light"] as const) {
			await page.emulateMedia({ colorScheme, forcedColors: "active" });
			const [head, track, canvasText] = await ink();
			expect(head).toEqual(canvasText);
			expect(track).toEqual([canvasText[0], "0.35"]);
		}
		await page.emulateMedia({ forcedColors: "none" });
		const [head, track] = await ink();
		expect(head).toEqual(["rgb(95, 107, 124)", "1"]);
		expect(track).toEqual(["rgba(95, 107, 124, 0.2)", "1"]);
	} finally {
		await browser.close();
	}
});
