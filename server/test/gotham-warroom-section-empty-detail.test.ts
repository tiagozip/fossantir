import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
const gotham = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
const warroom = await Bun.file(new URL("web/gotham/warroom.css", root)).text();

test("War Room summary header separates timestamp and empty filtered state wraps long owners", async () => {
	const longOwner = "CommunityGardenCoordinator".repeat(5);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1120, height: 700 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-shell"><div class="gx-wr"><header class="gx-wr-head"></header><aside class="gx-wr-side"></aside><main class="gx-wr-main"><div class="gx-wr-section-head"><h2>Room summary</h2><span class="gx-wr-faint">Opened 12/28/2026, 11:45:59 PM</span></div><div class="gx-wr-card gx-wr-pane"><div class="gx-wr-faint gx-wr-none">No tasks for ${longOwner}<button class="bp6-button bp6-minimal bp6-small" type="button">Clear filter</button></div></div></main></div></div></body></html>`);
		await page.addStyleTag({ content: `${core}\n${gotham}\n${warroom}` });
		const measureHead = () =>
			page.locator(".gx-wr-section-head").evaluate((head) => {
				const main = head.closest(".gx-wr-main") as HTMLElement;
				const first = head.children[0].getBoundingClientRect();
				const second = head.children[1].getBoundingClientRect();
				const sameRow = Math.min(first.bottom, second.bottom) > Math.max(first.top, second.top);
				return {
					sameRow,
					horizontalGap: second.left - first.right,
					verticalGap: second.top - first.bottom,
					overflow: Math.max(first.right, second.right) - main.getBoundingClientRect().right,
				};
			});
		const wide = await measureHead();
		expect(wide.sameRow).toBe(true);
		expect(wide.horizontalGap).toBeGreaterThanOrEqual(12);
		expect(wide.overflow).toBeLessThanOrEqual(1);
		for (const width of [480, 320, 280, 240, 200]) {
			await page.setViewportSize({ width, height: 700 });
			if (width === 320) await page.evaluate(() => document.querySelector(".gx-wr")?.classList.add("gx-wr-collapsed"));
			const compact = await measureHead();
			expect(compact.overflow).toBeLessThanOrEqual(1);
			if (compact.sameRow) expect(compact.horizontalGap).toBeGreaterThanOrEqual(12);
			else expect(compact.verticalGap).toBeGreaterThanOrEqual(4);
			const emptyBounds = await page.locator(".gx-wr-none").evaluate((el) => {
				const pane = el.closest(".gx-wr-pane") as HTMLElement;
				const range = document.createRange();
				range.selectNodeContents(el);
				const button = el.querySelector("button") as HTMLElement;
				const edge = pane.getBoundingClientRect().right;
				return {
					textOverflow: range.getBoundingClientRect().right - edge,
					buttonOverflow: button.getBoundingClientRect().right - edge,
				};
			});
			expect(emptyBounds.textOverflow).toBeLessThanOrEqual(1);
			expect(emptyBounds.buttonOverflow).toBeLessThanOrEqual(1);
		}
	} finally {
		await browser.close();
	}
});
