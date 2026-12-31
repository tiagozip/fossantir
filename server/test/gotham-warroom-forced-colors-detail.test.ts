import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);
const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
const gotham = await Bun.file(new URL("web/gotham/gotham.css", root)).text();
const warroom = await Bun.file(new URL("web/gotham/warroom.css", root)).text();

const markup = `<html class="bp6-dark"><body class="bp6-dark"><div class="gx-shell"><div class="gx-wr"><header class="gx-wr-head"><span class="gx-wr-avatars"><span class="gx-avatar" style="width:18px;height:18px;background:#4c90f0">AR</span></span><span class="gx-wr-chip">2026-06-12</span></header><aside class="gx-wr-side"><button class="bp6-button bp6-minimal gx-plain gx-wr-facet"><span>Alpha</span><span class="gx-wr-facet-n">3</span><span class="gx-wr-bar"><span class="gx-wr-bar-fill" style="width:60%"></span></span></button><button class="bp6-button bp6-minimal gx-plain gx-wr-facet"><span>Empty</span><span class="gx-wr-facet-n">0</span><span class="gx-wr-bar"><span class="gx-wr-bar-zero" style="width:0%"></span></span></button></aside><main class="gx-wr-main"><div class="gx-wr-card gx-wr-donuts"><div class="gx-wr-donut"><svg viewBox="0 0 140 140" width="128" height="128"><circle cx="70" cy="70" r="52" fill="none" stroke="var(--gx-bg-hover)" stroke-width="20"></circle></svg></div></div><div class="gx-wr-card gx-wr-chart"><svg viewBox="0 0 300 240"><line x1="20" x2="280" y1="120" y2="120" stroke="var(--gx-border-soft)"></line><text x="10" y="124">4</text></svg></div><div class="gx-wr-card gx-wr-pane"><div class="gx-wr-filter-chip"><span class="gx-wr-faint">Owner</span><span>Alex</span></div><ul class="gx-wr-objects"><li class="gx-wr-object"><span class="gx-wr-square" style="background:#4c90f0"><svg class="gx-icon" width="14" height="14" viewBox="0 0 16 16"><path d="M0 0h16v16H0z"></path></svg></span></li></ul></div></main></div></div></body></html>`;

test("War Room badges, facet bars, chart axes and cards stay visible in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		for (const colorScheme of ["light", "dark"] as const) {
			const page = await browser.newPage({ viewport: { width: 960, height: 700 }, forcedColors: "active", colorScheme });
			await page.setContent(markup);
			await page.addStyleTag({ content: `${core}\n${gotham}\n${warroom}` });
			const state = await page.evaluate(() => {
				const canvasText = getComputedStyle(document.body).color;
				const canvasBg = getComputedStyle(document.body).backgroundColor;
				const borderOf = (selector: string) => {
					const style = getComputedStyle(document.querySelector(selector) as Element);
					return { style: style.borderTopStyle, width: Number.parseFloat(style.borderTopWidth), color: style.borderTopColor };
				};
				const icon = getComputedStyle(document.querySelector(".gx-wr-square .gx-icon") as Element);
				const barFill = document.querySelector(".gx-wr-bar-fill") as HTMLElement;
				const barZero = document.querySelector(".gx-wr-bar-zero") as HTMLElement;
				const chartText = getComputedStyle(document.querySelector(".gx-wr-chart text") as Element);
				const chartLine = getComputedStyle(document.querySelector(".gx-wr-chart line") as Element);
				const donutTrack = getComputedStyle(document.querySelector(".gx-wr-donut circle") as Element);
				return {
					canvasText,
					canvasBg,
					square: borderOf(".gx-wr-square"),
					card: borderOf(".gx-wr-card"),
					chip: borderOf(".gx-wr-chip"),
					filterChip: borderOf(".gx-wr-filter-chip"),
					avatar: borderOf(".gx-wr .gx-avatar"),
					bar: borderOf(".gx-wr-bar"),
					iconFill: icon.fill,
					barFillBg: getComputedStyle(barFill).backgroundColor,
					barFillWidth: barFill.getBoundingClientRect().width,
					barZeroWidth: barZero.getBoundingClientRect().width,
					chartTextFill: chartText.fill,
					chartLineStroke: chartLine.stroke,
					donutTrackStroke: donutTrack.stroke,
				};
			});
			for (const border of [state.square, state.card, state.chip, state.filterChip, state.avatar, state.bar]) {
				expect(border.style).toBe("solid");
				expect(border.width).toBeGreaterThanOrEqual(1);
				expect(border.color).toBe(state.canvasText);
			}
			expect(state.iconFill).toBe(state.canvasText);
			expect(state.iconFill).not.toBe(state.canvasBg);
			expect(state.barFillBg).toBe(state.canvasText);
			expect(state.barFillWidth).toBeGreaterThan(20);
			expect(state.barZeroWidth).toBe(0);
			expect(state.chartTextFill).toBe(state.canvasText);
			expect(state.chartLineStroke).toBe(state.canvasText);
			expect(state.donutTrackStroke).toBe(state.canvasText);
			await page.close();
		}
		const normal = await browser.newPage({ viewport: { width: 960, height: 700 }, forcedColors: "none", colorScheme: "dark" });
		await normal.setContent(markup);
		await normal.addStyleTag({ content: `${core}\n${gotham}\n${warroom}` });
		for (const selector of [".gx-wr-square", ".gx-wr-card", ".gx-wr-chip", ".gx-wr-filter-chip", ".gx-wr .gx-avatar", ".gx-wr-bar"]) {
			expect(await normal.locator(selector).first().evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("none");
		}
		expect(await normal.locator(".gx-wr-square .gx-icon").evaluate((el) => getComputedStyle(el).fill)).toBe("rgb(255, 255, 255)");
		await normal.close();
	} finally {
		await browser.close();
	}
});
