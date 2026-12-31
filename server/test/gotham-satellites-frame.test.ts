import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";

let browser: Browser;

beforeAll(async () => {
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
});

test("satellite compact ruler keeps collection window bars above time ticks", async () => {
	const page = await browser.newPage({ viewport: { width: 256, height: 480 } });
	try {
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark" style="margin:0;height:100vh"><main class="gx-sat"><nav class="gx-sat-rail"></nav><div class="gx-sat-body"><div class="gx-sat-top"><section class="gx-sat-stage"></section></div><footer class="gx-sat-timeline"><div class="gx-sat-tl-row"></div><div class="gx-sat-tl-ruler"><button type="button" class="gx-sat-tl-pass" style="left:45%;width:12%"></button><span class="gx-sat-tl-tick" style="left:25%">12:00</span><span class="gx-sat-tl-tick" style="left:50%">12:10</span><span class="gx-sat-tl-tick" style="left:75%">12:20</span><span class="gx-sat-tl-tick" style="left:50%">12:30</span></div></footer></div></main></body></html>');
		await page.addStyleTag({ content: "* {box-sizing:border-box}" });
		await page.addStyleTag({ path: `${import.meta.dir}/../../web/gotham/satellites.css` });
		for (const width of [200, 224, 240, 256, 319, 320]) {
			await page.setViewportSize({ width, height: 480 });
			const geometry = await page.locator(".gx-sat-tl-ruler").evaluate((ruler) => {
				const rect = ruler.getBoundingClientRect();
				const bar = ruler.querySelector(".gx-sat-tl-pass")?.getBoundingClientRect();
				const tick = [...ruler.querySelectorAll<HTMLElement>(".gx-sat-tl-tick")].find((item) => getComputedStyle(item).display !== "none")?.getBoundingClientRect();
				if (!bar || !tick) throw new Error("Missing satellite ruler bar or tick");
				return { rulerTop: rect.top, rulerBottom: rect.bottom, barTop: bar.top, barBottom: bar.bottom, tickTop: tick.top, tickBottom: tick.bottom };
			});
			expect(geometry.barTop).toBeGreaterThanOrEqual(geometry.rulerTop);
			expect(geometry.barBottom).toBeLessThanOrEqual(geometry.tickTop);
			expect(geometry.tickBottom).toBeLessThanOrEqual(geometry.rulerBottom);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("satellite timeline ruler keeps its keyboard focus ring inset inside the footer", async () => {
	const page = await browser.newPage({ viewport: { width: 854, height: 480 } });
	try {
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark" style="margin:0;height:100vh"><main class="gx-sat"><nav class="gx-sat-rail"></nav><div class="gx-sat-body"><div class="gx-sat-top"><section class="gx-sat-stage"></section></div><footer class="gx-sat-timeline"><div class="gx-sat-tl-row"><button type="button" class="bp6-button bp6-minimal gx-sat-tl-btn">Go Live</button></div><div class="gx-sat-tl-ruler" role="slider" tabindex="0" aria-label="Simulation time"></div></footer></div></main></body></html>');
		await page.addStyleTag({ content: "* {box-sizing:border-box}" });
		await page.addStyleTag({ path: `${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css` });
		await page.addStyleTag({ path: `${import.meta.dir}/../../web/gotham/satellites.css` });
		await page.locator(".gx-sat-tl-btn").focus();
		await page.keyboard.press("Tab");
		const readRuler = () =>
			page.locator(".gx-sat-tl-ruler").evaluate((element) => {
				const style = getComputedStyle(element);
				const rect = element.getBoundingClientRect();
				const footer = element.closest(".gx-sat-timeline")?.getBoundingClientRect();
				if (!footer) throw new Error("Missing satellite timeline footer");
				const width = Number.parseFloat(style.outlineWidth);
				const offset = Number.parseFloat(style.outlineOffset);
				return {
					focused: document.activeElement === element,
					outlineStyle: style.outlineStyle,
					outlineWidth: style.outlineWidth,
					outlineOffset: style.outlineOffset,
					outlineColor: style.outlineColor,
					ringTop: rect.top - offset - width,
					ringRight: rect.right + offset + width,
					ringBottom: rect.bottom + offset + width,
					ringLeft: rect.left - offset - width,
					footerTop: footer.top,
					footerRight: footer.right,
					footerBottom: footer.bottom,
					footerLeft: footer.left,
				};
			});
		const normal = await readRuler();
		expect(normal.focused).toBe(true);
		expect(normal.outlineStyle).toBe("solid");
		expect(normal.outlineWidth).toBe("2px");
		expect(normal.outlineOffset).toBe("-2px");
		expect(normal.ringTop).toBeGreaterThanOrEqual(normal.footerTop);
		expect(normal.ringRight).toBeLessThanOrEqual(normal.footerRight);
		expect(normal.ringBottom).toBeLessThanOrEqual(normal.footerBottom);
		expect(normal.ringLeft).toBeGreaterThanOrEqual(normal.footerLeft);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const forced = await readRuler();
			expect(forced.outlineStyle).toBe("solid");
			expect(forced.outlineWidth).toBe("2px");
			expect(forced.outlineOffset).toBe("-2px");
			expect(forced.ringRight).toBeLessThanOrEqual(forced.footerRight);
			expect(forced.ringBottom).toBeLessThanOrEqual(forced.footerBottom);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("satellite panel header remains separated in forced colors", async () => {
	const page = await browser.newPage({ viewport: { width: 854, height: 480 } });
	try {
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><aside class="gx-sat-panel"><header class="gx-sat-head"><span>Sensor capabilities</span></header><div class="gx-sat-scroll">Civilian imaging catalog</div></aside></body></html>');
		await page.addStyleTag({ content: "* {box-sizing:border-box}" });
		await page.addStyleTag({ path: `${import.meta.dir}/../../web/gotham/satellites.css` });
		const normal = await page.locator(".gx-sat-head").evaluate((element) => getComputedStyle(element).borderBottomWidth);
		expect(normal).toBe("0px");
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			const state = await page.locator(".gx-sat-head").evaluate((element) => {
				const style = getComputedStyle(element);
				return { width: style.borderBottomWidth, style: style.borderBottomStyle, color: style.borderBottomColor, background: style.backgroundColor, height: element.getBoundingClientRect().height };
			});
			expect(state.width).toBe("1px");
			expect(state.style).toBe("solid");
			expect(state.color).not.toBe(state.background);
			expect(state.height).toBe(48);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("the satellite sidebar leaves the globe toolbar inside the globe on narrow screens", async () => {
	const page = await browser.newPage();
	try {
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark" style="margin:0;height:100vh"><main class="gx-sat"><nav class="gx-sat-rail"></nav><div class="gx-sat-body"><div class="gx-sat-top"><aside class="gx-sat-panel"></aside><section class="gx-sat-stage"><article class="gx-sat-card"><header><h2>Sentinel-2A</h2><button type="button" aria-label="Close details" style="width:24px;height:24px;flex:none">x</button></header><dl>${Array.from({ length: 14 }, (_, i) => `<div class="gx-sat-kv"><dt>Field ${i}</dt><dd>Civilian imaging window ${i}</dd></div>`).join("")}</dl></article><div class="gx-sat-tools"><button>+</button></div></section></div><footer class="gx-sat-timeline"></footer></div></main></body></html>`);
		await page.addStyleTag({ content: "* {box-sizing:border-box}" });
		await page.addStyleTag({ path: `${import.meta.dir}/../../web/gotham/satellites.css` });
		for (const width of [320, 390, 854, 1920]) {
			await page.setViewportSize({ width, height: 480 });
			const rail = await page.locator(".gx-sat-rail").boundingBox();
			const panel = await page.locator(".gx-sat-panel").boundingBox();
			const stage = await page.locator(".gx-sat-stage").boundingBox();
			const tools = await page.locator(".gx-sat-tools").boundingBox();
			if (!rail || !panel || !stage || !tools) throw new Error("Missing satellite workspace frame");
			expect(stage.x).toBe(panel.x + panel.width);
			expect(stage.width).toBeGreaterThanOrEqual(72);
			expect(tools.x).toBeGreaterThanOrEqual(stage.x);
			expect(tools.x + tools.width).toBeLessThanOrEqual(width);
			const card = await page.locator(".gx-sat-card").evaluate((el) => {
				const rect = el.getBoundingClientRect();
				const close = el.querySelector("header button")?.getBoundingClientRect();
				return {
					x: rect.x,
					y: rect.y,
					width: rect.width,
					height: rect.height,
					bottom: rect.bottom,
					scrolls: el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === "auto",
					closeContained: !!close && close.left >= rect.left && close.right <= rect.right && close.top >= rect.top && close.bottom <= rect.bottom,
				};
			});
			expect(card.x).toBeGreaterThanOrEqual(rail.x + rail.width);
			expect(card.x + card.width).toBeLessThanOrEqual(tools.x);
			expect(card.bottom).toBeLessThanOrEqual(stage.y + stage.height - 12);
			expect(card.width).toBeGreaterThanOrEqual(180);
			expect(card.closeContained).toBe(true);
			if (width >= 854) {
				expect(panel.width).toBe(360);
				expect(card.x).toBeGreaterThanOrEqual(stage.x);
				if (width === 854) expect(card.scrolls).toBe(true);
				if (width === 1920) expect(card.width).toBe(300);
			}
		}
	} finally {
		await page.close();
	}
}, 240_000);
