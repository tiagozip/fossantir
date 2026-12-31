import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { PNG } from "pngjs";

const root = new URL("../../", import.meta.url);

test("keeps timeline scale rules, tick marks, notes and action dividers visible in forced colors", async () => {
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 500, height: 350 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div class="gg-graph"><div class="gg-note">Note</div><div class="gg-panel-tools"><span class="gg-tools-divider"></span></div><div class="gg-chart" style="height:313px"><section class="gg-count-axis"><div class="gg-count-grid" style="bottom:0%"><span>0</span></div><div class="gg-count-grid" style="bottom:50%"><span>100</span></div><div class="gg-count-grid" style="bottom:100%"><span>200</span></div></section><div class="gg-col"><div class="gg-stack"><span style="height:100%;background:#4c90f0"></span></div><span class="gg-tick">1960</span></div><div class="gg-col"><div class="gg-stack"><span style="height:0.5%;background:#4c90f0"></span></div><span class="gg-tick"></span></div><div class="gg-col"><div class="gg-stack"></div><span class="gg-tick"></span></div></div></div></body></html>`);
		const grids = page.locator(".gg-count-grid");
		const geometry = await grids.evaluateAll((all) => all.map((el) => ({ top: el.getBoundingClientRect().top, height: el.getBoundingClientRect().height })));
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			expect(await grids.evaluateAll((all) => all.map((el) => {
				const style = getComputedStyle(el);
				const text = getComputedStyle(el.querySelector("span") as HTMLElement);
				return { width: style.borderBottomWidth, kind: style.borderBottomStyle, contrast: style.borderBottomColor === text.color };
			}))).toEqual([{ width: "2px", kind: "solid", contrast: true }, { width: "1px", kind: "solid", contrast: true }, { width: "1px", kind: "solid", contrast: true }]);
			expect(await page.locator(".gg-count-axis").evaluate((el) => {
				const rule = getComputedStyle(el, "::before");
				return { width: rule.borderLeftWidth, kind: rule.borderLeftStyle, contrast: rule.borderLeftColor === getComputedStyle(el.querySelector("span") as HTMLElement).color };
			})).toEqual({ width: "2px", kind: "solid", contrast: true });
			expect(await page.locator(".gg-tick").first().evaluate((el) => {
				const rule = getComputedStyle(el, "::before");
				return { width: rule.borderLeftWidth, kind: rule.borderLeftStyle, contrast: rule.borderLeftColor === getComputedStyle(el).color };
			})).toEqual({ width: "1px", kind: "solid", contrast: true });
			expect(await page.locator(".gg-note").evaluate((el) => {
				const style = getComputedStyle(el);
				return { width: style.borderTopWidth, kind: style.borderTopStyle, contrast: style.borderTopColor === style.color };
			})).toEqual({ width: "1px", kind: "solid", contrast: true });
			expect(await page.locator(".gg-tools-divider").evaluate((el) => {
				const style = getComputedStyle(el);
				const note = document.querySelector(".gg-note");
				if (!note) throw new Error("Missing note");
				return { width: style.borderLeftWidth, kind: style.borderLeftStyle, contrast: style.borderLeftColor === getComputedStyle(note).color };
			})).toEqual({ width: "1px", kind: "solid", contrast: true });
			expect(await grids.evaluateAll((all) => all.map((el) => ({ top: el.getBoundingClientRect().top, height: el.getBoundingClientRect().height })))).toEqual(geometry);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect(await grids.nth(1).evaluate((el) => ({ border: getComputedStyle(el).borderBottomWidth, gradient: getComputedStyle(el).backgroundImage !== "none" }))).toEqual({ border: "0px", gradient: true });
		expect(await page.locator(".gg-note").evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("0px");
		const shot = PNG.sync.read(await page.screenshot());
		const bins = await page.locator(".gg-col").evaluateAll((all) => all.map((el) => {
			const rect = el.getBoundingClientRect();
			const stack = el.querySelector(".gg-stack")?.getBoundingClientRect();
			if (!stack) throw new Error("Missing timeline stack");
			return { x: Math.round(rect.left + rect.width / 2), top: Math.floor(stack.bottom - 4), bottom: Math.ceil(stack.bottom) };
		}));
		let visibleBarPixels = 0;
		for (let y = bins[1].top; y < bins[1].bottom; y++) {
			const s = (y * shot.width + bins[1].x) * 4;
			const e = (y * shot.width + bins[2].x) * 4;
			if (shot.data[s + 2] - shot.data[e + 2] > 20) visibleBarPixels++;
		}
		expect(visibleBarPixels).toBeGreaterThan(0);
		expect(await page.evaluate(() => {
			const baseline = document.querySelector(".gg-count-grid")?.getBoundingClientRect();
			const shortBar = document.querySelectorAll(".gg-stack > span")[1]?.getBoundingClientRect();
			if (!baseline || !shortBar) throw new Error("Missing timeline baseline or short bar");
			return { height: shortBar.height > 0, clearsBaseline: shortBar.bottom <= baseline.top + 0.01 };
		})).toEqual({ height: true, clearsBaseline: true });
	} finally {
		await browser.close();
	}
});
