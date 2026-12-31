import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = `${import.meta.dir}/../..`;

test("the AI detections legend keeps a visible edge in both forced-color palettes", async () => {
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv"><div class="gx-mv-stage"><div class="gx-mv-canvas"><div class="gx-mv-legend"><header>AI detections</header><label class="gx-mv-legend-row">Vehicle</label></div></div></div></div></body></html>');
		await page.addStyleTag({ content: css });
		const measure = () =>
			page.evaluate(() => {
				const legend = document.querySelector(".gx-mv-legend");
				const canvas = document.querySelector(".gx-mv-canvas");
				if (!legend || !canvas) throw new Error("Missing legend");
				const style = getComputedStyle(legend);
				const box = legend.getBoundingClientRect();
				return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineColor: style.outlineColor, canvas: getComputedStyle(canvas).backgroundColor, width: box.width, height: box.height };
			});
		const normal = await measure();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await measure();
			expect({ colorScheme, style: forced.outlineStyle, width: forced.outlineWidth }).toMatchObject({ style: "solid", width: "1px" });
			expect(forced.outlineColor).not.toBe(forced.canvas);
			expect(forced.width).toBe(normal.width);
			expect(forced.height).toBe(normal.height);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect((await measure()).outlineStyle).not.toBe("solid");
	} finally {
		await browser.close();
	}
}, 60000);

test("the panel bar filter trigger keeps an edge in both forced-color palettes", async () => {
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv"><aside class="gx-mv-panel"><div class="gx-mv-panel-bar"><button type="button" class="bp6-button bp6-small bp6-minimal gx-mv-select">All images</button></div></aside></div></body></html>');
		await page.addStyleTag({ content: css });
		const measure = () =>
			page.evaluate(() => {
				const select = document.querySelector(".gx-mv-select");
				if (!select) throw new Error("Missing filter trigger");
				const style = getComputedStyle(select);
				const box = select.getBoundingClientRect();
				return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset, outlineColor: style.outlineColor, background: style.backgroundColor, width: box.width, height: box.height };
			});
		const normal = await measure();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await measure();
			expect({ colorScheme, style: forced.outlineStyle, width: forced.outlineWidth, offset: forced.outlineOffset }).toMatchObject({ style: "solid", width: "1px", offset: "-1px" });
			expect(forced.outlineColor).not.toBe(forced.background);
			expect(forced.width).toBe(normal.width);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect((await measure()).outlineStyle).not.toBe("solid");
	} finally {
		await browser.close();
	}
}, 60000);

test("the min confidence slider stays visible in both forced-color palettes", async () => {
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv"><div class="gx-mv-stage"><div class="gx-mv-hud-bar"><div class="gx-mv-slider"><div class="bp6-slider"><div class="bp6-slider-track"><div class="bp6-slider-progress bp6-intent-primary"></div><div class="bp6-slider-progress"></div></div><span class="bp6-slider-handle"></span></div></div></div></div></div></body></html>');
		await page.addStyleTag({ content: css });
		const measure = () =>
			page.evaluate(() => {
				const read = (selector: string) => {
					const element = document.querySelector(selector);
					if (!element) throw new Error(`Missing ${selector}`);
					const style = getComputedStyle(element);
					const box = element.getBoundingClientRect();
					return { background: style.backgroundColor, outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, width: box.width, height: box.height };
				};
				const bar = getComputedStyle(document.querySelector(".gx-mv-hud-bar") as Element).backgroundColor;
				return { bar, track: read(".bp6-slider-track"), fill: read(".bp6-slider-progress.bp6-intent-primary"), handle: read(".bp6-slider-handle") };
			});
		const normal = await measure();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await measure();
			expect({ colorScheme, style: forced.track.outlineStyle, width: forced.track.outlineWidth }).toMatchObject({ style: "solid", width: "1px" });
			expect({ colorScheme, fill: forced.fill.background }).not.toMatchObject({ colorScheme, fill: forced.bar });
			expect({ colorScheme, handle: forced.handle.outlineStyle }).toMatchObject({ handle: "solid" });
			expect(forced.track.width).toBe(normal.track.width);
			expect(forced.track.height).toBe(normal.track.height);
		}
		await page.emulateMedia({ forcedColors: "none" });
		const restored = await measure();
		expect(restored.track.outlineStyle).not.toBe("solid");
		expect(restored.handle.outlineStyle).not.toBe("solid");
	} finally {
		await browser.close();
	}
}, 60000);

test("review popovers keep a visible frame in both forced-color palettes", async () => {
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-mv"></div><div class="bp6-portal gx-mv-menu"><div class="bp6-popover"><div class="bp6-popover-content"><ul class="bp6-menu" role="menu"><li><a class="bp6-menu-item" role="menuitem">Send to Gaia</a></li></ul></div></div></div></body></html>');
		await page.addStyleTag({ content: css });
		const measure = () =>
			page.evaluate(() => {
				const content = document.querySelector(".gx-mv-menu .bp6-popover-content");
				if (!content) throw new Error("Missing popover content");
				const style = getComputedStyle(content);
				const box = content.getBoundingClientRect();
				return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset, outlineColor: style.outlineColor, background: style.backgroundColor, page: getComputedStyle(document.body).backgroundColor, width: box.width, height: box.height };
			});
		const normal = await measure();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await measure();
			expect({ colorScheme, style: forced.outlineStyle, width: forced.outlineWidth, offset: forced.outlineOffset }).toMatchObject({ style: "solid", width: "1px", offset: "-1px" });
			expect(forced.outlineColor).not.toBe(forced.page);
			expect(forced.width).toBe(normal.width);
			expect(forced.height).toBe(normal.height);
		}
		await page.emulateMedia({ forcedColors: "none" });
		expect((await measure()).outlineStyle).not.toBe("solid");
	} finally {
		await browser.close();
	}
}, 60000);
