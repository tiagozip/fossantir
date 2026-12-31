import { expect, test } from "bun:test";
import { chromium } from "playwright";

const blueprint = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
const sheet = await Bun.file("web/gotham/video.css").text();
const frame = await Bun.file("web/gotham/video-frame.css").text();

const markup = `<!doctype html><html class="bp6-dark"><head><style>
*,*::before,*::after{box-sizing:border-box}html,body{height:100%;margin:0}body{display:flex;flex-direction:column}.shell{height:32px;flex:none;background:#30404d}.gx-vd{flex:1!important}
${blueprint}\n${sheet}\n${frame}
</style></head><body class="bp6-dark"><div class="shell"></div><div class="gx-vd"><aside class="gx-vd-panel"><div class="gx-vd-panel-head"><span>Tagging</span><button class="bp6-button">Mark in</button></div><div class="gx-vd-panel-bar"><button class="bp6-button">Actions</button><button class="bp6-button gx-vd-select"><span class="bp6-button-text">Civilian international airport northern apron camera with a very long source name</span></button></div><div class="gx-vd-context">Tagging to</div><div class="gx-vd-cards"><div class="gx-vd-source">Apron camera</div><div class="gx-vd-source">Apron observation</div><div class="gx-vd-source">Gate observation</div><div class="gx-vd-source">Taxiway observation</div></div><div class="gx-vd-panel-foot">Tag observation</div></aside><div class="gx-vd-stage"><div class="gx-vd-topbar">Apron camera</div><div class="gx-vd-player"></div><div class="gx-vd-transport"><span class="gx-vd-clock">14:50:30 Z</span><span class="gx-vd-spacer"></span><button class="bp6-button">Start</button><button class="bp6-button">1x</button><button class="bp6-button">15s</button><button class="bp6-button">Step back</button><button class="bp6-button gx-vd-play">Pause</button><button class="bp6-button">Step forward</button><button class="bp6-button">15s</button><button class="bp6-button">1x</button><span class="gx-vd-archived">Archived</span><span class="gx-vd-spacer"></span><span class="gx-vd-faint">00:00 / 02:00</span></div><div class="gx-vd-timeline"><div class="gx-vd-ticks">ZULU</div><div class="gx-vd-rail"></div><div class="gx-vd-histogram"></div><span class="gx-vd-head-line" style="left:0%"><span style="translate:0% 0">14:00:00</span></span></div></div></div></body></html>`;

test("video frame fits the native 1154 by 644 tagging screenshot", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent(markup);
		const bounds = async (selector: string) => {
			const box = await page.locator(selector).boundingBox();
			return { x: box?.x, y: box?.y, width: box?.width, height: box?.height };
		};
		expect(await bounds(".gx-vd-panel")).toEqual({ x: 0, y: 32, width: 280, height: 612 });
		expect(await page.locator(".gx-vd-panel, .gx-vd-panel-head, .gx-vd-panel-bar, .gx-vd-panel-foot").evaluateAll((elements) => elements.map((element) => getComputedStyle(element).backgroundColor))).toEqual(["rgb(35, 48, 57)", "rgb(37, 51, 61)", "rgb(37, 51, 61)", "rgb(32, 42, 51)"]);
		expect(await bounds(".gx-vd-panel-head")).toEqual({ x: 0, y: 32, width: 92, height: 30 });
		expect(await bounds(".gx-vd-panel-bar")).toEqual({ x: 92, y: 32, width: 187, height: 30 });
		expect(await bounds(".gx-vd-context")).toEqual({ x: 0, y: 62, width: 279, height: 24 });
		expect(await bounds(".gx-vd-stage")).toEqual({ x: 280, y: 32, width: 874, height: 612 });
		expect(await bounds(".gx-vd-topbar")).toEqual({ x: 280, y: 32, width: 874, height: 32 });
		expect(await bounds(".gx-vd-player")).toEqual({ x: 280, y: 64, width: 874, height: 457 });
		expect(await bounds(".gx-vd-transport")).toEqual({ x: 280, y: 521, width: 874, height: 28 });
		expect(await page.locator(".gx-vd-transport").evaluate((element) => getComputedStyle(element).borderTop)).toBe("1px solid rgb(32, 42, 51)");
		expect(await bounds(".gx-vd-timeline")).toEqual({ x: 280, y: 549, width: 874, height: 95 });
		expect(await bounds(".gx-vd-histogram")).toEqual({ x: 280, y: 592, width: 874, height: 52 });
		const timelinePaint = await page.locator(".gx-vd-rail, .gx-vd-histogram").evaluateAll((layers) =>
			layers.map((layer) => {
				const style = getComputedStyle(layer);
				return [style.backgroundColor, style.borderBottomWidth];
			}),
		);
		expect(timelinePaint).toEqual([["rgb(48, 63, 76)", "0px"], ["rgb(48, 63, 76)", "0px"]]);
		expect(await page.locator(".gx-vd-histogram").evaluate((element) => [getComputedStyle(element).paddingBottom, getComputedStyle(element).backgroundImage])).toEqual(["20px", "linear-gradient(rgba(0, 0, 0, 0) calc(100% - 20px), rgb(22, 31, 37) calc(100% - 20px))"]);
		for (const left of ["0%", "50%", "100%"]) {
			const playhead = page.locator(".gx-vd-head-line");
			await playhead.evaluate((element, value) => {
				(element as HTMLElement).style.left = `clamp(1px, ${value}, 100% - 1px)`;
				(element.firstElementChild as HTMLElement).style.translate = `${-Number.parseFloat(value)}% 0`;
			}, left);
			const label = await playhead.locator("span").boundingBox();
			const stage = await bounds(".gx-vd-stage");
			expect(label?.x).toBeGreaterThanOrEqual(stage.x ?? 0);
			expect((label?.x ?? 0) + (label?.width ?? 0)).toBeLessThanOrEqual((stage.x ?? 0) + (stage.width ?? 0));
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1154);
		}
		expect(await page.locator(".gx-vd-panel-bar").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(187);
		await page.setViewportSize({ width: 800, height: 500 });
		expect((await bounds(".gx-vd-stage")).width).toBe(520);
		expect((await bounds(".gx-vd-timeline")).y).toBe(405);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(800);
		expect(await page.locator(".gx-vd-transport").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(520);
		await page.setViewportSize({ width: 700, height: 420 });
		expect(await page.locator(".gx-vd-transport").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(420);
		await page.setViewportSize({ width: 500, height: 420 });
		expect(await page.locator(".gx-vd-transport").evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(500);
		await page.setViewportSize({ width: 800, height: 180 });
		expect(await page.locator(".gx-vd-cards").evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(180);
		expect((await bounds(".gx-vd-player")).height ?? 0).toBeGreaterThan(0);
		for (const width of [80, 100, 120, 140, 159, 160, 180, 181, 220, 221, 320]) {
			for (const height of [180, 186, 187, 200, 201, 218, 219]) {
				await page.setViewportSize({ width, height });
				const shortStage = await bounds(".gx-vd-stage");
				const shortTimeline = await bounds(".gx-vd-timeline");
				expect((await bounds(".gx-vd-player")).height ?? 0).toBeGreaterThan(0);
				expect((shortTimeline.y ?? 0) + (shortTimeline.height ?? 0)).toBeLessThanOrEqual((shortStage.y ?? 0) + (shortStage.height ?? 0));
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			}
		}
		for (const width of [80, 120, 320]) {
			for (const height of [80, 100, 120, 140, 164]) {
				await page.setViewportSize({ width, height });
				expect((await bounds(".gx-vd-player")).height ?? 0).toBeGreaterThan(0);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
				expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
			}
		}
		await page.setViewportSize({ width: 320, height: 568 });
		const mobilePanel = await bounds(".gx-vd-panel");
		const mobileStage = await bounds(".gx-vd-stage");
		expect(mobilePanel.width).toBe(320);
		expect(mobileStage.width).toBe(320);
		expect(mobileStage.y).toBeGreaterThanOrEqual((mobilePanel.y ?? 0) + (mobilePanel.height ?? 0));
		expect((await bounds(".gx-vd-player")).height).toBeGreaterThan(100);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(568);
	} finally {
		await browser.close();
	}
});

test("compact tagging context keeps close clip and mark out inside their controls", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 160, height: 644 } });
		await page.setContent(markup.replace('<div class="gx-vd-context">Tagging to</div>', '<div class="gx-vd-context">Tagging to<span class="gx-vd-context-pill"><span class="gx-icon" style="width:12px;height:12px;flex:none"></span><span class="gx-vd-context-title">Civilian apron inspection</span><button type="button" class="bp6-button bp6-minimal gx-plain" aria-label="Close clip"><span style="width:12px;height:12px"></span></button></span><button type="button" class="bp6-button bp6-small bp6-intent-warning" style="flex-shrink:0;margin-left:auto;min-height:20px;white-space:nowrap">Mark out</button></div>'));
		for (const width of [80, 100, 120, 140, 159, 160, 180, 181, 200, 320, 1154]) {
			await page.setViewportSize({ width, height: 644 });
			const bounds = await page.locator(".gx-vd-context").evaluate((element) => {
				const pill = element.querySelector(".gx-vd-context-pill")?.getBoundingClientRect();
				const close = element.querySelector('[aria-label="Close clip"]')?.getBoundingClientRect();
				const mark = element.querySelector(".bp6-intent-warning")?.getBoundingClientRect();
				return { width: element.clientWidth, scrollWidth: element.scrollWidth, pillRight: pill?.right, closeRight: close?.right, markRight: mark?.right, right: element.getBoundingClientRect().right };
			});
			expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width);
			expect(bounds.closeRight).toBeLessThanOrEqual(bounds.pillRight ?? 0);
			expect(bounds.markRight).toBeLessThanOrEqual(bounds.right);
		}
	} finally {
		await browser.close();
	}
});

test("read-only video hides an empty tagging footer until a message appears", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent(markup.replace('<div class="gx-vd-panel-foot">Tag observation</div>', '<footer class="gx-vd-panel-foot"></footer>'));
		expect(await page.locator(".gx-vd-panel-foot").boundingBox()).toBeNull();
		const cardsHeight = (await page.locator(".gx-vd-cards").boundingBox())?.height ?? 0;
		expect(cardsHeight).toBe(558);
		await page.locator(".gx-vd-panel-foot").evaluate((element) => {
			const span = document.createElement("span");
			span.className = "gx-vd-saved";
			span.textContent = "Could not enter full screen";
			element.append(span);
		});
		expect((await page.locator(".gx-vd-panel-foot").boundingBox())?.height ?? 0).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});

test("keyboard focus rings stay inside clipping video frame boundaries", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		const shell = await Bun.file("web/gotham/gotham.css").text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${shell}\n${sheet}\n${frame}</style></head><body class="bp6-dark"><div class="gx-shell"><header style="height:32px;flex:none"></header><main class="gx-main"><div class="gx-vd"><aside class="gx-vd-panel"><div class="gx-vd-panel-head"><span>Tagging</span></div><div class="gx-vd-panel-bar"><button class="bp6-button bp6-minimal bp6-small">Actions</button></div><div class="gx-vd-context">Tagging to <span class="gx-vd-context-pill"><span class="gx-vd-context-title">Apron inspection</span><button type="button" class="bp6-button bp6-minimal gx-plain" aria-label="Close clip">×</button></span></div><div class="gx-vd-cards"></div><footer class="gx-vd-panel-foot"></footer></aside><div class="gx-vd-stage"><div class="gx-vd-topbar">Apron camera</div><div class="gx-vd-player"></div><div class="gx-vd-transport"></div><div class="gx-vd-timeline" role="slider" tabindex="0"><div class="gx-vd-ticks">ZULU</div><div class="gx-vd-rail"></div><div class="gx-vd-histogram"></div></div></div></div></main></div></body></html>`);
		const checkUnclipped = async (targetSelector: string, containerSelector: string) => {
			await page.locator(targetSelector).focus();
			return page.evaluate(([target, container]) => {
				const el = document.querySelector(target);
				const clip = document.querySelector(container);
				if (!el || !clip) return null;
				const r = el.getBoundingClientRect();
				const c = clip.getBoundingClientRect();
				const cs = getComputedStyle(el);
				const extent = (Number.parseFloat(cs.outlineWidth) || 0) + (Number.parseFloat(cs.outlineOffset) || 0);
				return {
					style: cs.outlineStyle,
					left: r.left - extent >= c.left,
					right: r.right + extent <= c.right,
					top: r.top - extent >= c.top,
					bottom: r.bottom + extent <= c.bottom,
				};
			}, [targetSelector, containerSelector] as const);
		};
		await page.keyboard.press("Tab");
		expect(await checkUnclipped(".gx-vd-panel-bar .bp6-button", ".gx-vd-panel-bar")).toEqual({ style: "solid", left: true, right: true, top: true, bottom: true });
		await page.keyboard.press("Tab");
		expect(await checkUnclipped(".gx-vd-context-pill .bp6-button", ".gx-vd-context-pill")).toEqual({ style: "solid", left: true, right: true, top: true, bottom: true });
		await page.keyboard.press("Tab");
		expect(await checkUnclipped(".gx-vd-timeline", ".gx-main")).toEqual({ style: "solid", left: true, right: true, top: true, bottom: true });
	} finally {
		await browser.close();
	}
});

test("forced-colors keeps video frame separators visible", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.emulateMedia({ forcedColors: "active" });
		await page.setContent(markup);
		const borders = await page.evaluate(() => {
			const edge = (selector: string, prop: "borderTopWidth" | "borderBottomWidth") => {
				const element = document.querySelector(selector);
				return element ? getComputedStyle(element)[prop] : "";
			};
			return {
				contextTop: edge(".gx-vd-context", "borderTopWidth"),
				contextBottom: edge(".gx-vd-context", "borderBottomWidth"),
				timelineTop: edge(".gx-vd-timeline", "borderTopWidth"),
				railTop: edge(".gx-vd-rail", "borderTopWidth"),
				railBottom: edge(".gx-vd-rail", "borderBottomWidth"),
			};
		});
		expect(borders).toEqual({
			contextTop: "1px",
			contextBottom: "1px",
			timelineTop: "1px",
			railTop: "1px",
			railBottom: "1px",
		});
	} finally {
		await browser.close();
	}
});

test("retired-source stage can scroll its hint without moving the shell", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
		const shell = await Bun.file("web/gotham/gotham.css").text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${shell}\n${sheet}\n${frame}</style></head><body class="bp6-dark"><div class="gx-shell"><header style="height:32px;flex:none"></header><main class="gx-main"><div class="gx-vd"><aside class="gx-vd-panel"></aside><div class="gx-vd-stage"><div class="bp6-non-ideal-state"><div class="bp6-non-ideal-state-visual" style="height:48px;width:48px"></div><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">No source selected</h4><div>Choose a camera from the source picker to start tagging.</div></div></div></div></div></main></div></body></html>`);
		const empty = page.locator(".gx-vd-stage > .bp6-non-ideal-state");
		expect(await empty.evaluate((element) => getComputedStyle(element).overflowY)).toBe("auto");
		expect(await empty.evaluate((element) => getComputedStyle(element).justifyContent)).toBe("safe center");
		const hint = page.getByText("Choose a camera from the source picker to start tagging.");
		await hint.scrollIntoViewIfNeeded();
		expect(await page.locator(".gx-main").evaluate((element) => element.scrollTop)).toBe(0);
		expect(await empty.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		await empty.evaluate((element) => {
			element.scrollTop = element.scrollHeight;
		});
		const text = await hint.boundingBox();
		expect((text?.y ?? 180) + (text?.height ?? 1)).toBeLessThanOrEqual(180);
		await page.setViewportSize({ width: 1154, height: 644 });
		expect((await hint.boundingBox())?.y ?? 0).toBeGreaterThan(300);
	} finally {
		await browser.close();
	}
});

test("short video error frame can scroll to its retry button", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 80, height: 100 } });
		const shell = await Bun.file("web/gotham/gotham.css").text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${shell}\n${sheet}\n${frame}</style></head><body class="bp6-dark"><div class="gx-shell"><header style="height:32px;flex:none"></header><main class="gx-main"><div class="gx-vd-loading"><div class="bp6-non-ideal-state"><div class="bp6-non-ideal-state-visual" style="width:48px;height:48px"></div><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">Could not load video sources</h4><div>Video sources are unavailable.</div></div><button type="button" class="bp6-button">Retry</button></div></div></main></div></body></html>`);
		const loading = page.locator(".gx-vd-loading");
		const visual = page.locator(".bp6-non-ideal-state-visual");
		const retry = page.getByRole("button", { name: "Retry" });
		const loadingAtTop = await loading.boundingBox();
		const visualAtTop = await visual.boundingBox();
		expect(visualAtTop?.y ?? -1).toBeGreaterThanOrEqual(loadingAtTop?.y ?? 32);
		await page.keyboard.press("Tab");
		expect(await page.locator(".gx-main").evaluate((element) => element.scrollTop)).toBe(0);
		expect(await loading.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		const box = await retry.boundingBox();
		expect((box?.y ?? 100) + (box?.height ?? 1)).toBeLessThanOrEqual(99.5);
		await page.setViewportSize({ width: 1154, height: 644 });
		const loadingBox = await loading.boundingBox();
		expect(loadingBox?.height).toBe(612);
		const centered = await retry.boundingBox();
		expect(centered?.y ?? 0).toBeGreaterThan(300);
	} finally {
		await browser.close();
	}
});

test("short split video keeps a visible picture above its transport and ruler", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 150 } });
		const shell = await Bun.file("web/gotham/gotham.css").text();
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${blueprint}\n${shell}\n${sheet}\n${frame}</style></head><body class="bp6-dark"><div class="gx-shell"><header style="height:32px;flex:none"></header><main class="gx-main"><div class="gx-vd"><aside class="gx-vd-panel"><div class="gx-vd-panel-head"><span>Tagging</span></div><div class="gx-vd-panel-bar"><button class="bp6-button">Actions</button></div><div class="gx-vd-context">Tagging to</div><div class="gx-vd-cards"><div class="gx-vd-source">Apron camera</div></div><footer class="gx-vd-panel-foot"><div class="bp6-input-group"><input class="bp6-input" placeholder="Tag observation"></div><span class="gx-vd-saved">Could not save</span></footer></aside><div class="gx-vd-stage"><div class="gx-vd-topbar">Apron camera</div><div class="gx-vd-player"></div><div class="gx-vd-transport"><span class="gx-vd-clock">14:50:30 Z</span><span class="gx-vd-spacer"></span><button class="bp6-button gx-vd-play">Pause</button></div><div class="gx-vd-timeline"><div class="gx-vd-ticks">ZULU</div><div class="gx-vd-rail"></div><div class="gx-vd-histogram"></div></div></div></div></main></div></body></html>`);
		for (const height of [80, 91, 92, 120, 135]) {
			await page.setViewportSize({ width: 800, height });
			expect((await page.locator(".gx-vd-player").boundingBox())?.height ?? 0).toBeGreaterThan(0);
			expect(await page.locator(".gx-vd-transport").evaluate((element) => getComputedStyle(element).display)).toBe("none");
			expect(await page.locator(".gx-vd-timeline").evaluate((element) => getComputedStyle(element).display)).toBe("none");
		}
		for (const height of [136, 140, 150, 157, 158, 180]) {
			await page.setViewportSize({ width: 800, height });
			const frame = await page.locator(".gx-vd-stage").evaluate((stage) => {
				const picture = stage.querySelector(".gx-vd-player")?.getBoundingClientRect();
				const timeline = stage.querySelector(".gx-vd-timeline")?.getBoundingClientRect();
				return { pictureHeight: picture?.height, timelineBottom: timeline?.bottom };
			});
			expect(frame.pictureHeight).toBeGreaterThan(0);
			expect(frame.timelineBottom).toBe(height);
		}
		await page.setViewportSize({ width: 800, height: 140 });
		await page.locator(".gx-vd-saved").scrollIntoViewIfNeeded();
		expect(await page.locator(".gx-main").evaluate((element) => element.scrollTop)).toBe(0);
		expect(await page.locator(".gx-vd-panel").evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		await page.locator(".gx-vd-panel").evaluate((element) => {
			element.scrollTop = element.scrollHeight;
		});
		const savedBox = await page.locator(".gx-vd-saved").boundingBox();
		expect((savedBox?.y ?? 140) + (savedBox?.height ?? 1)).toBeLessThanOrEqual(140);
	} finally {
		await browser.close();
	}
});

test("large video viewports keep the native side panel and fixed chrome", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		await page.setContent(markup);
		for (const [width, height] of [[1920, 1080], [2560, 1440], [3840, 2160], [2560, 1080], [1920, 600]]) {
			await page.setViewportSize({ width, height });
			const frame = await page.evaluate(() => {
				const box = (selector: string) => {
					const rect = document.querySelector(selector)?.getBoundingClientRect();
					return rect ? [rect.x, rect.y, rect.width, rect.height] : [];
				};
				return { panel: box(".gx-vd-panel"), stage: box(".gx-vd-stage"), player: box(".gx-vd-player"), transport: box(".gx-vd-transport"), timeline: box(".gx-vd-timeline"), document: [document.documentElement.scrollWidth, document.documentElement.scrollHeight] };
			});
			expect(frame.panel).toEqual([0, 32, 280, height - 32]);
			expect(frame.stage).toEqual([280, 32, width - 280, height - 32]);
			expect(frame.player).toEqual([280, 64, width - 280, height - 64 - 28 - 95]);
			expect(frame.transport).toEqual([280, height - 123, width - 280, 28]);
			expect(frame.timeline).toEqual([280, height - 95, width - 280, 95]);
			expect(frame.document).toEqual([width, height]);
		}
	} finally {
		await browser.close();
	}
});

test("transport play button keeps the native 56 by 16 footprint for play and pause", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent(markup.replace('<button class="bp6-button gx-vd-play">Pause</button>', '<button type="button" class="bp6-button bp6-small bp6-intent-primary gx-vd-play"><span class="bp6-icon bp6-icon-pause" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" /></svg></span><span class="bp6-button-text">Pause</span></button>'));
		const play = page.locator(".gx-vd-play");
		for (const label of ["Pause", "Play"]) {
			await play.locator(".bp6-button-text").evaluate((element, text) => {
				element.textContent = text;
			}, label);
			const box = await play.boundingBox();
			expect([box?.width, box?.height]).toEqual([56, 16]);
			expect(await play.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
			expect(await play.locator(".bp6-icon svg").evaluate((element) => [element.getBoundingClientRect().width, element.getBoundingClientRect().height])).toEqual([12, 12]);
			expect((box?.y ?? 0) - 521).toBeGreaterThanOrEqual(5);
			expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(549);
		}
	} finally {
		await browser.close();
	}
});

test("desktop transport clock keeps the best measured 6px native inset", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent(markup);
		const clock = page.locator(".gx-vd-clock");
		expect((await clock.boundingBox())?.x).toBe(289);
		await page.setViewportSize({ width: 750, height: 644 });
		expect((await clock.boundingBox())?.x).toBe(283);
		await page.setViewportSize({ width: 320, height: 568 });
		const box = await clock.boundingBox();
		expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
	} finally {
		await browser.close();
	}
});

test("tagging title, context caption and ruler labels use the native 9px type", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.setContent(markup);
		expect(await page.locator(".gx-vd-context").evaluate((element) => getComputedStyle(element).fontSize)).toBe("9px");
		await page.locator(".gx-vd-panel-head > span").evaluate((element) => element.classList.add("gx-vd-panel-title"));
		expect(await page.locator(".gx-vd-panel-title").evaluate((element) => getComputedStyle(element).fontSize)).toBe("9px");
		expect(await page.locator(".gx-vd-ticks").evaluate((element) => getComputedStyle(element).fontSize)).toBe("9px");
		expect(await page.locator(".gx-vd-context").boundingBox()).toEqual({ x: 0, y: 62, width: 279, height: 24 });
	} finally {
		await browser.close();
	}
});
