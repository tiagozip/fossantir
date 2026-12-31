import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia rail and panel seams keep focus and active cues visible in forced colors", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const [blueprint, css, frame] = await Promise.all([
			Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text(),
			Bun.file(join(root, "web/gotham/gotham.css")).text(),
			Bun.file(join(root, "web/gotham/gaia-frame.css")).text(),
		]);
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>*{box-sizing:border-box}body{margin:0}.fixture{height:calc(100dvh - 32px)}</style><style>${blueprint}\n${css}\n${frame}</style></head><body class="bp6-dark"><header class="gx-bar"></header><main class="fixture"><div class="gx-gaia"><div class="gx-gaia-body"><nav class="gx-side-rail"><button class="bp6-button bp6-minimal gx-side-btn gx-on">Layers</button><button class="bp6-button bp6-minimal gx-side-btn">Filters</button></nav><aside class="gx-left"><div class="gx-tabs bp6-tabs"><div class="bp6-tab-list" style="display:flex"><button class="bp6-tab" aria-selected="true">Map layers</button><button class="bp6-tab" aria-selected="false">Data sources</button><div class="bp6-tab-indicator-wrapper" style="height:42px;width:90px"><div class="bp6-tab-indicator"></div></div></div></div><div class="bp6-input-group gx-left-search"><input class="bp6-input" aria-label="Search this map" /></div><div class="gx-tree"><button class="bp6-button bp6-minimal gx-tree-row gx-tree-child">Amsterdam</button></div></aside><aside class="gx-fp"><div class="bp6-input-group gx-fp-find"><input class="bp6-input" aria-label="Filter facet" /></div><div class="gx-fp-scroll"><button class="bp6-button bp6-minimal gx-fp-row">Facet 1</button></div></aside><aside class="gx-bp"><div class="bp6-input-group gx-bp-search"><input class="bp6-input" aria-label="Search board" /></div></aside><section class="gx-map-area"><div class="gx-map"><div class="gx-draft-hint">Click to add vertex</div><div class="gx-float-col"><button class="bp6-button bp6-minimal gx-float-btn gx-active">Drawing tools</button><button class="bp6-button bp6-minimal gx-float-btn">Basemap</button></div><nav class="gx-rail"><button class="bp6-button bp6-minimal gx-rail-btn gx-active">Selection panel</button><button class="bp6-button bp6-minimal gx-rail-btn">Object list</button><button class="bp6-button bp6-minimal gx-rail-btn">Comments</button></nav><div class="gx-tool-col"><button class="bp6-button bp6-minimal gx-tool gx-active">Polygon</button><button class="bp6-button bp6-minimal gx-tool">Point</button></div><div class="gx-map-controls"><div class="gx-control-group"><button class="bp6-button bp6-minimal gx-tool">Zoom in</button><button class="bp6-button bp6-minimal gx-tool">Zoom out</button></div></div></div></section><aside class="gx-sel"><header class="gx-sel-head">Selection</header><div class="gx-sel-scroll"><button class="bp6-button bp6-minimal gx-sel-linkrow">Link 1</button></div></aside><output class="gx-copy-notice">Deleted point <button class="bp6-button bp6-minimal">Undo</button></output></div><footer class="gx-status"><button class="bp6-button bp6-minimal gx-status-icon gx-active">Timeline</button><button class="bp6-button bp6-minimal gx-status-icon">Tracks</button></footer></div></main><div class="bp6-portal"><div class="gx-legend"><button class="bp6-button bp6-minimal gx-legend-row">Airports</button></div></div></body></html>`);
		const focusedRail = page.getByRole("button", { name: "Object list", exact: true });
		await focusedRail.focus();
		expect(await focusedRail.evaluate((element: HTMLElement) => element === document.activeElement)).toBe(true);
		const focusOffset = await focusedRail.evaluate((element: HTMLElement) => Number.parseFloat(getComputedStyle(element).outlineOffset));
		expect(focusOffset).toBeLessThan(0);
		const focusedTool = page.getByRole("button", { name: "Point", exact: true });
		await focusedTool.focus();
		const toolFocusOffset = await focusedTool.evaluate((element: HTMLElement) => Number.parseFloat(getComputedStyle(element).outlineOffset));
		expect(toolFocusOffset).toBeLessThan(0);
		for (const name of ["Amsterdam", "Link 1", "Facet 1", "Airports"]) {
			const row = page.getByRole("button", { name, exact: true });
			await row.focus();
			const rowFocusOffset = await row.evaluate((element: HTMLElement) => Number.parseFloat(getComputedStyle(element).outlineOffset));
			expect(rowFocusOffset).toBeLessThan(0);
		}

		await page.emulateMedia({ forcedColors: "active" });
		const state = await page.evaluate(() => {
			const styleOf = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				return getComputedStyle(element);
			};
			const active = styleOf(".gx-rail-btn.gx-active");
			const idle = styleOf(".gx-rail-btn:not(.gx-active)");
			const selHead = styleOf(".gx-sel-head");
			const tabs = styleOf(".gx-tabs");
			const tabIndicator = styleOf(".gx-tabs .bp6-tab-indicator");
			const sideOn = styleOf(".gx-side-rail .gx-side-btn.gx-on");
			const sideIdle = styleOf(".gx-side-rail .gx-side-btn:not(.gx-on)");
			const floatActive = styleOf(".gx-float-btn.gx-active");
			const floatIdle = styleOf(".gx-float-btn:not(.gx-active)");
			const toolActive = styleOf(".gx-tool-col .gx-tool.gx-active");
			const toolIdle = styleOf(".gx-tool-col .gx-tool:not(.gx-active)");
			const statusActive = styleOf(".gx-status-icon.gx-active");
			const statusIdle = styleOf(".gx-status-icon:not(.gx-active)");
			return {
				activeBg: active.backgroundColor,
				activeColor: active.color,
				idleBg: idle.backgroundColor,
				idleColor: idle.color,
				selHeadBorderBottom: selHead.borderBottomWidth,
				selHeadBorderTop: selHead.borderTopWidth,
				tabsBorderTop: tabs.borderTopWidth,
				tabIndicatorBg: tabIndicator.backgroundColor,
				tabsBg: tabs.backgroundColor,
				sideDistinct: sideOn.backgroundColor !== sideIdle.backgroundColor && sideOn.color !== sideIdle.color,
				floatDistinct: floatActive.backgroundColor !== floatIdle.backgroundColor || floatActive.color !== floatIdle.color,
				toolDistinct: toolActive.backgroundColor !== toolIdle.backgroundColor || toolActive.color !== toolIdle.color,
				statusDistinct: statusActive.backgroundColor !== statusIdle.backgroundColor || statusActive.color !== statusIdle.color,
			};
		});
		expect(state.activeBg !== state.idleBg || state.activeColor !== state.idleColor).toBe(true);
		expect(state.selHeadBorderBottom).toBe("1px");
		expect(state.selHeadBorderTop).toBe("1px");
		expect(state.tabsBorderTop).toBe("1px");
		expect(state.tabIndicatorBg).not.toBe(state.tabsBg);
		expect(state.sideDistinct).toBe(true);
		expect(state.floatDistinct).toBe(true);
		expect(state.toolDistinct).toBe(true);
		expect(state.statusDistinct).toBe(true);
		expect(await page.locator(".gx-left-search").evaluate((element: HTMLElement) => getComputedStyle(element).outlineWidth)).toBe("1px");
		expect(await page.locator(".gx-copy-notice").evaluate((element: HTMLElement) => getComputedStyle(element).outlineWidth)).toBe("1px");
		expect(await page.locator(".gx-draft-hint").evaluate((element: HTMLElement) => getComputedStyle(element).outlineWidth)).toBe("1px");
		for (const [containerSelector, label] of [
			[".gx-left-search", "Search this map"],
			[".gx-fp-find", "Filter facet"],
			[".gx-bp-search", "Search board"],
		] as const) {
			await page.getByLabel(label).focus();
			const focusOutline = await page.locator(containerSelector).evaluate((element: HTMLElement) => getComputedStyle(element).outlineWidth);
			expect(focusOutline).toBe("2px");
		}
		await page.getByRole("button", { name: "Selection panel", exact: true }).click({ trial: true, timeout: 5000 });
		await focusedRail.click({ trial: true, timeout: 5000 });
		await focusedTool.click({ trial: true, timeout: 5000 });
		await page.getByRole("button", { name: "Undo", exact: true }).click({ trial: true, timeout: 5000 });
	} finally {
		await browser.close();
	}
});
