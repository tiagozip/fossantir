import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("removes Maverick component transitions when reduced motion is requested", async () => {
	const root = `${import.meta.dir}/../..`;
	const css = (
		await Promise.all(
			["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()),
		)
	).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ reducedMotion: "reduce" });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><span class="gx-mv-progress-track"><span></span></span><button class="bp6-button bp6-minimal gx-mv-thumb gx-on">Image</button></body></html>');
		await page.addStyleTag({ content: css });
		const transitions = async () =>
			page.locator(".gx-mv-progress-track span, .gx-mv-thumb").evaluateAll((elements) =>
				elements.map((element) => ({ duration: getComputedStyle(element).transitionDuration, property: getComputedStyle(element).transitionProperty })),
			);
		expect(await transitions()).toEqual([
			{ duration: "0s", property: "none" },
			{ duration: "0s", property: "none" },
		]);
		await page.getByRole("button", { name: "Image" }).hover();
		expect(await transitions()).toEqual([
			{ duration: "0s", property: "none" },
			{ duration: "0s", property: "none" },
		]);
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await transitions()).toEqual([
			{ duration: "0.2s", property: "width" },
			{ duration: "0.12s", property: "border-color" },
		]);
	} finally {
		await browser.close();
	}
});
