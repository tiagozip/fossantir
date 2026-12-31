import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
const styles = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
const warroom = await Bun.file(new URL("web/gotham/warroom.css", root)).text();

test("War Room secondary text remains readable on its surfaces", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-shell"><div class="gx-wr"><aside class="gx-wr-side"><div class="gx-wr-group">Rooms</div><button class="bp6-button bp6-minimal gx-plain gx-wr-facet"><span>Room</span><span class="gx-wr-facet-n">4</span></button></aside><main class="gx-wr-main"><div class="gx-wr-card"><span class="gx-wr-faint">No updates</span><table class="bp6-html-table bp6-interactive gx-wr-table"><tbody><tr class="gx-wr-done"><td class="gx-wr-task-text">Completed task</td></tr></tbody></table></div></main></div></div></body></html>');
		await page.addStyleTag({ content: `${core}\n${styles}\n${warroom}` });
		const contrast = async (selector: string) => page.locator(selector).evaluate((element) => {
			const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
			const luminance = (value: number[]) => value.map((channel) => {
				const c = channel / 255;
				return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			}).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
			let surface: Element | null = element;
			let alphaLeft = 1;
			const composite = [0, 0, 0];
			while (surface && alphaLeft > 0) {
				const color = getComputedStyle(surface).backgroundColor;
				const values = (color.match(/[\d.]+/g) ?? []).map(Number);
				const alpha = values[3] ?? 1;
				for (let i = 0; i < 3; i++) composite[i] += (values[i] ?? 0) * alpha * alphaLeft;
				alphaLeft *= 1 - alpha;
				surface = surface.parentElement;
			}
			if (alphaLeft > 0) throw new Error("Missing opaque background");
			const foreground = luminance(rgb(getComputedStyle(element).color));
			const background = luminance(composite);
			return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
		});
		for (const selector of [".gx-wr-group", ".gx-wr-facet-n", ".gx-wr-card > .gx-wr-faint", ".gx-wr-task-text"]) expect(await contrast(selector)).toBeGreaterThanOrEqual(4.5);
		await page.locator(".gx-wr-facet").hover();
		expect(await contrast(".gx-wr-facet-n")).toBeGreaterThanOrEqual(4.5);
		await page.locator(".gx-wr-facet").evaluate((facet) => facet.classList.add("gx-active"));
		expect(await contrast(".gx-wr-facet-n")).toBeGreaterThanOrEqual(4.5);
		await page.locator(".gx-wr-task-text").hover();
		expect(await contrast(".gx-wr-task-text")).toBeGreaterThanOrEqual(4.5);
		await page.locator(".gx-wr-done").evaluate((row) => row.classList.add("gx-wr-picked"));
		expect(await contrast(".gx-wr-task-text")).toBeGreaterThanOrEqual(4.5);
	} finally {
		await browser.close();
	}
});
