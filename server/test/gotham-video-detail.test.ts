import { expect, test } from "bun:test";
import { chromium } from "playwright";

const styles = new URL("../../web/gotham/video.css", import.meta.url);

const mounted = async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
	await page.setContent(`
		<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd">
			<div class="gx-vd-source"><span class="gx-vd-thumb">V</span><span class="gx-vd-card-text"><strong>Apron camera</strong><small>Camera, 02:00</small></span></div>
			<div class="gx-vd-note gx-on"><button class="gx-vd-note-head"><span class="gx-vd-thumb">O</span><span class="gx-vd-card-text"><strong>Ground vehicle</strong><small>Observation</small></span><span class="gx-vd-stamp">14:20:00</span></button><div class="gx-vd-note-body"><div class="gx-vd-qc"><span>QC status</span><button>Unvalidated</button></div><button class="gx-vd-linked bp6-button"><svg class="gx-icon" width="14" height="14" style="fill:#C87619"><path d="M0 0h14v14z"/></svg>Link to object</button></div></div>
			<span class="gx-vd-clock">14:20:00 Z</span><span class="gx-vd-faint">00:12 / 02:00</span>
		</div></body></html>
	`);
	const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
	await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
	return { browser, page };
};

test("FMV cards use the dense native component measurements", async () => {
	const { browser, page } = await mounted();
	try {
		const source = page.locator(".gx-vd-source");
		const note = page.locator(".gx-vd-note");
		const thumb = page.locator(".gx-vd-thumb").first();
		expect(await source.evaluate((el) => getComputedStyle(el).padding)).toBe("6px 8px");
		expect(await source.evaluate((el) => getComputedStyle(el).gap)).toBe("8px");
		expect(await note.evaluate((el) => getComputedStyle(el).marginLeft)).toBe("24px");
		expect(await thumb.evaluate((el) => [getComputedStyle(el).width, getComputedStyle(el).height])).toEqual(["28px", "24px"]);
		expect(await note.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(48, 63, 76)");
		expect(await page.locator(".gx-vd-note.gx-on .gx-vd-note-head").evaluate((el) => getComputedStyle(el).backgroundImage)).toContain("rgb(56, 74, 88)");
	} finally {
		await browser.close();
	}
});

test("FMV QC and zulu clock retain their evidence-backed accents", async () => {
	const { browser, page } = await mounted();
	try {
		const qc = page.locator(".gx-vd-qc");
		const clock = page.locator(".gx-vd-clock");
		expect(await qc.evaluate((el) => getComputedStyle(el).minHeight)).toBe("26px");
		expect(await qc.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(118, 99, 84)");
		const linked = page.locator(".gx-vd-linked");
		expect(await linked.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(53, 90, 116)");
		const disabledPaint = await linked.evaluate((el) => {
			el.setAttribute("disabled", "");
			const reference = document.createElement("button");
			reference.className = "bp6-button";
			reference.disabled = true;
			el.after(reference);
			const paint = (element: Element) => {
				const style = getComputedStyle(element);
				return [style.backgroundColor, style.color];
			};
			return { actual: paint(el), expected: paint(reference) };
		});
		expect(disabledPaint.actual).toEqual(disabledPaint.expected);
		expect(await clock.evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, color: getComputedStyle(el).color, font: getComputedStyle(el).fontSize, line: getComputedStyle(el).lineHeight }))).toEqual({ background: "rgba(0, 0, 0, 0)", color: "rgb(72, 175, 240)", font: "12px", line: "20px" });
		const stampContrast = await page.locator(".gx-vd-stamp").evaluate((el) => {
			const rgb = (value: string) => (value.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n) / 255);
			const lum = (channels: number[]) => {
				const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const style = getComputedStyle(el);
			const l1 = lum(rgb(style.color));
			const l2 = lum(rgb(style.backgroundColor));
			return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
		});
		expect(stampContrast).toBeGreaterThanOrEqual(4.5);
		const subtitleContrast = await page.locator(".gx-vd-note.gx-on .gx-vd-card-text small").evaluate((el) => {
			const rgb = (value: string) => (value.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n) / 255);
			const lum = (channels: number[]) => {
				const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const header = el.closest(".gx-vd-note-head");
			if (!header) throw new Error("Missing observation header");
			const colors = getComputedStyle(header).backgroundImage.match(/rgba?\([^)]+\)/g);
			if (!colors?.length) throw new Error("Missing observation header fill");
			const l1 = lum(rgb(getComputedStyle(el).color));
			const l2 = lum(rgb(colors[colors.length - 1]));
			return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
		});
		expect(subtitleContrast).toBeGreaterThanOrEqual(4.5);
	} finally {
		await browser.close();
	}
});

test("FMV QC grouping survives the user's forced-color palette", async () => {
	const { browser, page } = await mounted();
	try {
		const qc = page.locator(".gx-vd-qc");
		const style = () => qc.evaluate((el) => {
			const style = getComputedStyle(el);
			const body = el.closest(".gx-vd-note");
			if (!body) throw new Error("Missing observation card");
			return { fill: style.backgroundColor, cardFill: getComputedStyle(body).backgroundColor, edge: style.outlineColor, width: style.outlineWidth };
		});
		expect(await style()).toMatchObject({ fill: "rgb(118, 99, 84)", width: "0px" });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme, forcedColors: "active" });
			const { fill, cardFill, edge, width } = await style();
			expect(fill).toBe(cardFill);
			expect(width).toBe("1px");
			expect(edge).not.toBe(fill);
		}
	} finally {
		await browser.close();
	}
});

test("FMV end tick stays inside the timeline at desktop and narrow widths", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd-ticks"><span class="gx-vd-zone">ZULU</span><span class="gx-vd-tick" style="left: 0%">14:00:00</span><span class="gx-vd-tick" style="left: 100%">14:02:00</span></div></body></html>');
		await page.addStyleTag({ content: `body{margin:0}.gx-vd-ticks{width:100%}${await Bun.file(styles).text()}` });
		for (const width of [874, 520, 220]) {
			await page.setViewportSize({ width, height: 120 });
			const tick = await page.locator(".gx-vd-tick").last().boundingBox();
			if (!tick) throw new Error("Missing final timeline tick");
			expect(tick.x + tick.width).toBeLessThanOrEqual(width);
			expect(tick.x).toBeGreaterThanOrEqual(0);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
		}
	} finally {
		await browser.close();
	}
});

test("FMV long source and observation titles stay truncated inside cards", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 420, height: 220 } });
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><button class="bp6-button bp6-minimal gx-plain gx-vd-source"><span class="bp6-button-text"><span class="gx-vd-thumb">V</span><span class="gx-vd-card-text"><strong>Very long civilian source camera title with multiple words and extra details</strong><small>Camera, 02:00</small></span><span>›</span></span></button><button class="bp6-button bp6-minimal gx-plain gx-vd-note-head"><span class="bp6-button-text"><span class="gx-vd-thumb">O</span><span class="gx-vd-card-text"><strong>Very long observation title that should stay in one line without overflowing cards</strong><small>Observation</small></span></span></button></body></html>');
		await page.addStyleTag({ content: await Bun.file(styles).text() });
		for (const selector of [".gx-vd-source", ".gx-vd-note-head"]) {
			const overflow = await page.locator(selector).evaluate((el) => el.scrollWidth - el.clientWidth);
			expect(overflow).toBeLessThanOrEqual(1);
		}
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd-panel" style="width: 280px"><div class="gx-vd-cards"><div class="gx-vd-note gx-on"><div class="gx-vd-note-body"><dl><dt>Note</dt><dd>${"civilian_inspection_token_".repeat(8)}</dd></dl></div></div></div></div></body></html>`);
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		const frame = await Bun.file(new URL("../../web/gotham/video-frame.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}\n${frame}` });
		expect(await page.locator(".gx-vd-note").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await page.locator(".gx-vd-note").evaluate((el) => el.getBoundingClientRect().right)).toBeLessThanOrEqual(280);
	} finally {
		await browser.close();
	}
});

test("FMV histogram leaves room for all bins in a compact timeline", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 874, height: 120 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd-timeline"><div class="gx-vd-histogram">${'<span style="height: 60%"></span>'.repeat(96)}</div></div></body></html>`);
		await page.addStyleTag({ content: `body{margin:0}${await Bun.file(styles).text()}` });
		const histogram = page.locator(".gx-vd-histogram");
		const wide = await histogram.locator("span").first().boundingBox();
		const next = await histogram.locator("span").nth(1).boundingBox();
		if (!wide || !next) throw new Error("Missing histogram bins");
		expect(next.x - wide.x - wide.width).toBeCloseTo(1, 1);
		for (const width of [160, 96, 80]) {
			await page.setViewportSize({ width, height: 120 });
			const bins = await histogram.evaluate((el) => ({
				widths: Array.from(el.children, (bin) => bin.getBoundingClientRect().width),
				overflow: el.scrollWidth - el.clientWidth,
			}));
			expect(Math.min(...bins.widths)).toBeGreaterThan(0);
			expect(bins.overflow).toBeLessThanOrEqual(1);
		}
	} finally {
		await browser.close();
	}
});

test("FMV selected and focused markers stay above coincident markers", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 640, height: 120 } });
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd-timeline"><div class="gx-vd-rail">
				<button class="gx-vd-marker gx-on" style="left: 50%" aria-label="Observation: Service vehicle" aria-pressed="true"></button>
				<button class="gx-vd-marker" style="left: 50%" aria-label="Observation: Ramp crew"></button>
			</div></div></body></html>
		`);
		await page.addStyleTag({ content: await Bun.file(styles).text() });
		const [selected, other] = await page.locator(".gx-vd-marker").all();
		const topMarker = () => selected.evaluate((el) => {
			const { x, y, width, height } = el.getBoundingClientRect();
			return document.elementFromPoint(x + width / 2, y + height / 2)?.getAttribute("aria-label");
		});
		expect(await topMarker()).toBe("Observation: Service vehicle");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		expect(await other.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
		expect(await topMarker()).toBe("Observation: Ramp crew");
	} finally {
		await browser.close();
	}
});

test("FMV timeline marks stay visible in forced-colors mode", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 640, height: 320 } });
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd">
				<div class="gx-vd-timeline">
					<div class="gx-vd-rail">
						<button type="button" class="gx-vd-marker" style="left: 20%" aria-label="Observation: Ramp crew"></button>
						<button type="button" class="gx-vd-marker gx-on" style="left: 40%" aria-label="Observation: Service vehicle" aria-pressed="true"></button>
					</div>
					<div class="gx-vd-histogram"><span style="height: 60%"></span></div>
					<span class="gx-vd-range" style="left: 10%; width: 50%"></span>
					<span class="gx-vd-head-line" style="left: 40%"><span>14:20:00</span></span>
					<span id="palette" style="forced-color-adjust: none; background: Canvas; color: CanvasText"></span>
				</div>
			</div></body></html>
		`);
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
		await page.emulateMedia({ forcedColors: "active" });
		const colors = await page.evaluate(() => {
			const style = (selector: string) => {
				const element = document.querySelector(selector);
				if (!element) throw new Error(`Missing ${selector}`);
				return getComputedStyle(element);
			};
			const fill = (selector: string) => style(selector).backgroundColor;
			return {
				rail: fill(".gx-vd-rail"),
				histogram: fill(".gx-vd-histogram"),
				markerOff: fill(".gx-vd-marker:not(.gx-on)"),
				markerOn: fill(".gx-vd-marker.gx-on"),
				bar: fill(".gx-vd-histogram span"),
				headLine: fill(".gx-vd-head-line"),
				headBadgeOutline: style(".gx-vd-head-line span").outlineStyle,
				headBadgePaint: [fill(".gx-vd-head-line span"), style(".gx-vd-head-line span").color],
				palette: [fill("#palette"), style("#palette").color],
				rangeBorder: style(".gx-vd-range").borderTopStyle,
			};
		});
		expect(colors.markerOff).not.toBe(colors.rail);
		expect(colors.markerOn).not.toBe(colors.rail);
		expect(colors.markerOn).not.toBe(colors.markerOff);
		expect(colors.bar).not.toBe(colors.histogram);
		expect(colors.headLine).not.toBe(colors.histogram);
		expect(colors.headBadgeOutline).toBe("solid");
		expect(colors.headBadgePaint).toEqual(colors.palette);
		expect(colors.rangeBorder).toBe("solid");
	} finally {
		await browser.close();
	}
});

test("FMV playback position counter uses tabular digits", async () => {
	const { browser, page } = await mounted();
	try {
		const faint = page.locator(".gx-vd-faint");
		expect(await faint.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toContain("tabular-nums");
	} finally {
		await browser.close();
	}
});

test("FMV object-link icon stays legible on the blue link button for every ontology colour", async () => {
	const { browser, page } = await mounted();
	try {
		const icon = page.locator(".gx-vd-linked .gx-icon");
		const ratio = async () => icon.evaluate((el) => {
			const rgb = (value: string) => (value.match(/\d+/g) ?? []).slice(0, 3).map((n) => Number(n) / 255);
			const lum = (channels: number[]) => {
				const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const l1 = lum(rgb(getComputedStyle(el).fill));
			const l2 = lum(rgb(getComputedStyle(el.closest("button") as Element).backgroundColor));
			return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
		});
		for (const color of ["#4C90F0", "#C87619", "#32A467", "#E76A6E", "#D1980B"]) {
			await icon.evaluate((el, value) => el.setAttribute("style", `fill:${value}`), color);
			expect(await ratio()).toBeGreaterThanOrEqual(3);
		}
	} finally {
		await browser.close();
	}
});

test("FMV text inputs keep a visible focus outline in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ forcedColors: "active" })).newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd"><div class="bp6-input-group"><input class="bp6-input" aria-label="Add observation"></div><textarea class="bp6-input gx-vd-note-text" aria-label="Note"></textarea></div></body></html>');
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
		for (const name of ["Add observation", "Note"]) {
			await page.getByLabel(name).focus();
			const outline = await page.getByLabel(name).evaluate((el) => {
				const style = getComputedStyle(el);
				return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
			});
			expect(outline.style).toBe("solid");
			expect(outline.width).toBeGreaterThanOrEqual(2);
		}
	} finally {
		await browser.close();
	}
});

test("FMV popovers keep a visible boundary in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ forcedColors: "active" })).newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="bp6-portal gx-vd-portal"><div class="bp6-popover bp6-minimal"><div class="bp6-popover-content"><ul class="bp6-menu"><li>Validated</li></ul></div></div></div></body></html>');
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
		const border = await page.locator(".bp6-popover").evaluate((el) => {
			const style = getComputedStyle(el);
			return { style: style.borderStyle, width: Number.parseFloat(style.borderTopWidth) };
		});
		expect(border.style).toBe("solid");
		expect(border.width).toBeGreaterThanOrEqual(1);
	} finally {
		await browser.close();
	}
});

test("FMV context pill stays visible against the context bar in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ forcedColors: "active" })).newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd"><div class="gx-vd-context"><span class="gx-vd-context-pill">Clip</span></div></div></body></html>');
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
		const paint = await page.evaluate(() => {
			const bar = getComputedStyle(document.querySelector(".gx-vd-context") as Element);
			const pill = getComputedStyle(document.querySelector(".gx-vd-context-pill") as Element);
			return { barBg: bar.backgroundColor, pillBorder: pill.borderStyle, pillWidth: Number.parseFloat(pill.borderTopWidth) };
		});
		expect(paint.pillBorder).toBe("solid");
		expect(paint.pillWidth).toBeGreaterThanOrEqual(1);
	} finally {
		await browser.close();
	}
});

test("FMV badges, stamps and thumbnail wells keep a boundary in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ forcedColors: "active" })).newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd"><span class="gx-vd-feed">V</span><span class="gx-vd-stamp">14:20:00</span><span class="gx-vd-archived">Archived</span><span class="gx-vd-thumb">V</span></div></body></html>');
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
		for (const name of ["gx-vd-feed", "gx-vd-stamp", "gx-vd-archived", "gx-vd-thumb"]) {
			const border = await page.locator(`.${name}`).evaluate((el) => {
				const style = getComputedStyle(el);
				return { style: style.borderStyle, width: Number.parseFloat(style.borderTopWidth) };
			});
			expect(border.style).toBe("solid");
			expect(border.width).toBeGreaterThanOrEqual(1);
		}
	} finally {
		await browser.close();
	}
});

test("FMV source card hover drops its transition when reduced motion is requested", async () => {
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd"><button class="gx-vd-source">Apron camera</button></div></body></html>');
		await page.addStyleTag({ content: await Bun.file(styles).text() });
		const source = page.locator(".gx-vd-source");
		const duration = () => source.evaluate((el) => getComputedStyle(el).transitionDuration);
		expect(await duration()).toBe("0s");
		await source.hover();
		expect(await duration()).toBe("0s");
		await page.mouse.down();
		expect(await duration()).toBe("0s");
		await page.mouse.up();
		await source.evaluate((el) => el.classList.add("gx-vd-other"));
		expect(await duration()).toBe("0s");
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await duration()).toBe("0.12s");
	} finally {
		await browser.close();
	}
});

test("FMV source picker keeps its boundary in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ forcedColors: "active" })).newPage();
		await page.setContent('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-vd"><button class="gx-vd-select bp6-button"><span class="bp6-button-text">Apron camera</span></button></div></body></html>');
		const core = await Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)).text();
		await page.addStyleTag({ content: `${core}\n${await Bun.file(styles).text()}` });
		const border = await page.locator(".gx-vd-select").evaluate((el) => {
			const style = getComputedStyle(el);
			return { style: style.borderTopStyle, width: Number.parseFloat(style.borderTopWidth) };
		});
		expect(border.style).toBe("solid");
		expect(border.width).toBeGreaterThanOrEqual(1);
	} finally {
		await browser.close();
	}
});
