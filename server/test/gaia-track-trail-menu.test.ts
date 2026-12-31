import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { chromium } from "playwright";

test("the trail action reports its state in the menu and the panel notice", async () => {
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gaia-track-trail-menu.tsx")], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"' } });
	const js = build.outputs.find((o) => o.path.endsWith(".js"));
	if (!js || !build.success) throw new Error(build.logs.join("\n"));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 420, height: 620 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>');
		await page.addStyleTag({ content: 'html, body, #root { height: 100%; margin: 0; } #root { display: flex; }' });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../node_modules/@blueprintjs/core/lib/css/blueprint.css") });
		await page.addStyleTag({ path: resolve(import.meta.dir, "../../web/gotham/gotham.css") });
		for (const css of build.outputs.filter((output) => output.path.endsWith(".css"))) await page.addStyleTag({ content: await css.text() });
		await page.addScriptTag({ content: await js.text() });
		const more = page.getByRole("button", { name: "More actions for Van 5" });
		await more.click();
		const show = page.getByRole("menuitem", { name: "Show trail" });
		await show.waitFor();
		expect(await show.evaluate((node) => node.classList.contains("bp6-active"))).toBe(false);
		await show.click();
		await page.getByText("Trail shown for Van 5.").waitFor();
		await more.click();
		const hide = page.getByRole("menuitem", { name: "Hide trail" });
		await hide.waitFor();
		expect(await hide.evaluate((node) => node.classList.contains("bp6-active"))).toBe(true);
		const fit = await hide.evaluate((node) => {
			const text = node.querySelector(".bp6-text-overflow-ellipsis, .bp6-fill") ?? node;
			return { clipped: text.scrollWidth > text.clientWidth + 1, height: node.getBoundingClientRect().height };
		});
		expect(fit.clipped).toBe(false);
		expect(fit.height).toBeGreaterThan(0);
		await hide.click();
		await page.getByText("Trail hidden for Van 5.").waitFor();
		const notice = await page.locator(".gx-track-panel-footer").boundingBox();
		const panel = await page.locator(".gx-track-panel").boundingBox();
		if (!notice || !panel) throw new Error("No panel boxes");
		expect(notice.y + notice.height).toBeLessThanOrEqual(panel.y + panel.height + 1);
	} finally {
		await browser.close();
	}
}, 240_000);
