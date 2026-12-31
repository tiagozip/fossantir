import { expect, test } from "bun:test";
import { chromium } from "playwright";

const core = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
const shared = await Bun.file("web/gotham/gotham.css").text();
const sheets = await Bun.file("web/gotham/sheets.css").text();

const bars = `
<div class="gx-sh-head"><span class="gx-sh-title-text">Flights sheet</span><span class="gx-sh-count">200 rows</span></div>
<div class="gx-sh-tabs"><div class="bp6-tabs"><div class="bp6-tab-list" role="tablist"><div class="bp6-tab" role="tab">All<span class="bp6-tag">200</span></div><div class="bp6-tab" role="tab">New<span class="bp6-tag">120</span></div></div></div><button class="bp6-button">Clear filters</button></div>`;

const footer = (selected: boolean) => `
<div class="gx-sh-foot">
  <span class="bp6-popover-target"><button class="bp6-button">Set status</button></span>
  <span class="gx-sh-foot-text">${selected ? "1 of 200 rows selected" : "Select rows to triage them or send them to another app"}</span>
  <span class="gx-toolbar-spacer"></span>
  <span class="gx-sh-foot-text gx-sh-editor">Last triaged by Alexandra Montgomery-Winchester on Nov 29, 09:00</span>
  <button class="bp6-button">Clear selection</button>
  <button class="bp6-button">Send to graph</button>
  <button class="bp6-button bp6-intent-primary">Send to map</button>
</div>`;

test("keyboard traversal scrolls both narrow sheet panes to offscreen controls", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		const controls = (kind: string) => Array.from({ length: 30 }, (_, i) => `<button class="bp6-button ${kind === "Type" ? "gx-sh-type" : ""}">${kind} ${i + 1}</button>`).join("");
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"><aside class="gx-sh-side"><div class="gx-sh-side-head">Object types</div><div class="gx-sh-types">${controls("Type")}</div></aside><section class="gx-sh-main"><div class="gx-sh-wrap" style="display:flex;flex-direction:column;align-items:flex-start">${controls("Asset")}</div></section></div></div></div></body></html>`);
		await page.getByText("Type 1", { exact: true }).focus();
		for (let i = 0; i < 29; i++) await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Type 30");
		expect(await page.locator(".gx-sh-types").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
		for (let i = 0; i < 30; i++) await page.keyboard.press("Tab");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Asset 30");
		expect(await page.locator(".gx-sh-wrap").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});

test("a narrow frame preserves a usable table pane and object-type rail", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"><aside class="gx-sh-side"><div class="gx-sh-side-head">Object types</div><div class="gx-sh-types"><button class="bp6-button gx-sh-type">Flights</button></div></aside><section class="gx-sh-main"><div class="gx-sh-wrap"><table class="bp6-html-table gx-sh-table"><thead><tr><th>Title</th></tr><tr class="gx-sh-filters"><th><input class="bp6-input" placeholder="Filter"></th></tr></thead><tbody><tr><td>Asset</td></tr></tbody></table></div></section></div></div></div></body></html>`);
		const metrics = await page.evaluate(() => {
			const aside = document.querySelector(".gx-sh-side")!.getBoundingClientRect();
			const pane = document.querySelector(".gx-sh-main")!.getBoundingClientRect();
			const body = document.querySelector(".gx-sh-body")!.getBoundingClientRect();
			return { asideWidth: aside.width, paneWidth: pane.width, bodyWidth: body.width, inside: pane.right <= body.right };
		});
		expect(metrics.asideWidth).toBeGreaterThanOrEqual(100);
		expect(metrics.paneWidth).toBeGreaterThanOrEqual(160);
		expect(metrics.inside).toBe(true);
		await page.getByPlaceholder("Filter").fill("Asset");
		await page.getByText("Flights").click();
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect((await page.locator(".gx-sh-side").boundingBox())?.width).toBe(260);
		expect((await page.locator(".gx-sh-main").boundingBox())?.width).toBe(1634);
	} finally {
		await browser.close();
	}
});

test("a narrow error description wraps inside the main pane", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"><aside class="gx-sh-side"></aside><section class="gx-sh-main"><div class="bp6-non-ideal-state"><div class="bp6-non-ideal-state-visual"><span class="bp6-icon bp6-icon-error"></span></div><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">Could not load objects</h4><div>The CriticalInfrastructureAssetInspections list did not load.</div></div><button class="bp6-button">Try again</button></div></section></div></div></div></body></html>`);
		const bounds = await page.evaluate(() => {
			const pane = document.querySelector(".gx-sh-main")!.getBoundingClientRect();
			const text = document.querySelector(".bp6-non-ideal-state-text")!.getBoundingClientRect();
			return { paneLeft: pane.left, paneRight: pane.right, textLeft: text.left, textRight: text.right, scrollWidth: document.querySelector(".gx-sh-main")!.scrollWidth, clientWidth: document.querySelector(".gx-sh-main")!.clientWidth };
		});
		expect(bounds.textLeft).toBeGreaterThanOrEqual(bounds.paneLeft);
		expect(bounds.textRight).toBeLessThanOrEqual(bounds.paneRight);
		expect(bounds.scrollWidth).toBe(bounds.clientWidth);
	} finally {
		await browser.close();
	}
});

test("a short window scrolls the sheet frame so filters and actions stay reachable", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 160 } });
		const rows = Array.from({ length: 20 }, (_, i) => `<tr><td>Asset ${i}</td></tr>`).join("");
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-head"><span class="gx-sh-title-text">Assets</span><span class="gx-toolbar-spacer"></span><span class="gx-sh-count">20 rows</span></div><div class="gx-sh-tabs">All New Reviewed Escalated Dismissed</div><div class="gx-sh-body"><aside class="gx-sh-side">Object types</aside><section class="gx-sh-main"><div class="gx-sh-wrap"><table class="bp6-html-table gx-sh-table"><thead><tr><th>Title</th></tr><tr class="gx-sh-filters"><th><input class="bp6-input" placeholder="Filter"></th></tr></thead><tbody>${rows}</tbody></table></div></section></div><div class="gx-sh-foot"><button class="bp6-button">Set status</button><span class="gx-sh-foot-text">Select rows to triage them or send them to another app</span><button class="bp6-button">Send to map</button></div></div></div></body></html>`);
		const before = await page.evaluate(() => ({ sheet: document.querySelector(".gx-sh")!.scrollHeight, available: document.querySelector(".gx-sh")!.clientHeight, pane: document.querySelector(".gx-sh-body")!.getBoundingClientRect().height }));
		expect(before.sheet).toBeGreaterThan(before.available);
		expect(before.pane).toBeGreaterThan(60);
		await page.getByPlaceholder("Filter").fill("Asset");
		await page.getByText("Send to map").click();
	} finally {
		await browser.close();
	}
});

test("status tabs remain scrollable without hiding clear filters", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [480, 375, 320]) {
			await page.setViewportSize({ width, height: 600 });
			await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-tabs"><div class="bp6-tabs"><div class="bp6-tab-list">${["All", "New", "Reviewed", "Escalated", "Dismissed"].map((name) => `<div class="bp6-tab">${name} <span class="bp6-tag">200</span></div>`).join("")}</div></div><span class="gx-toolbar-spacer"></span><button class="bp6-button bp6-small">Clear filters</button></div><div class="gx-sh-body"></div></div></div></body></html>`);
			const bounds = await page.evaluate(() => {
				const toolbar = document.querySelector(".gx-sh-tabs") as HTMLElement;
				const tabs = toolbar.querySelector(".bp6-tabs") as HTMLElement;
				const clear = toolbar.querySelector("button") as HTMLButtonElement;
				const toolbarBounds = toolbar.getBoundingClientRect();
				const clearBounds = clear.getBoundingClientRect();
				return {
					toolbarOverflow: toolbar.scrollWidth > toolbar.clientWidth,
					tabsScrollable: tabs.scrollWidth > tabs.clientWidth,
					clearInside: clearBounds.right <= toolbarBounds.right && clearBounds.top >= toolbarBounds.top && clearBounds.bottom <= toolbarBounds.bottom,
					clearHeight: clearBounds.height,
					clearWhiteSpace: getComputedStyle(clear).whiteSpace,
					documentWidth: document.documentElement.scrollWidth,
				};
			});
			expect(bounds.toolbarOverflow).toBe(false);
			expect(bounds.tabsScrollable).toBe(true);
			expect(bounds.clearInside).toBe(true);
			expect(bounds.clearHeight).toBe(24);
			expect(bounds.clearWhiteSpace).toBe("nowrap");
			expect(bounds.documentWidth).toBeLessThanOrEqual(width);
			const lastTab = await page.locator(".gx-sh-tabs .bp6-tabs").evaluate((el) => {
				el.scrollLeft = el.scrollWidth;
				const pane = el.getBoundingClientRect();
				const tab = el.querySelector(".bp6-tab:last-child")?.getBoundingClientRect();
				const clear = el.parentElement?.querySelector("button")?.getBoundingClientRect();
				if (!tab || !clear) throw new Error("Missing toolbar controls");
				return { left: tab.left, right: tab.right, paneLeft: pane.left, paneRight: pane.right, clearLeft: clear.left };
			});
			expect(lastTab.left).toBeGreaterThanOrEqual(lastTab.paneLeft);
			expect(lastTab.right).toBeLessThanOrEqual(lastTab.paneRight + 1);
			expect(lastTab.right).toBeLessThanOrEqual(lastTab.clearLeft);
			await page.getByText("Clear filters").click();
		}
	} finally {
		await browser.close();
	}
});

test("sheet title stays readable without pushing the row count outside the frame", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
		const title = "CriticalInfrastructureSecurityIncidentsAndEscalationReports".repeat(8);
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-head"><span class="gx-sh-title-text">${title}</span><span class="gx-toolbar-spacer"></span><span class="gx-muted">Saved 10:30</span><span class="gx-sh-count">200 rows</span></div><div class="gx-sh-body"></div></div></div></body></html>`);
		const bounds = await page.evaluate(() => {
			const head = document.querySelector(".gx-sh-head") as HTMLElement;
			const title = document.querySelector(".gx-sh-title-text") as HTMLElement;
			const count = document.querySelector(".gx-sh-count") as HTMLElement;
			return { overflow: head.scrollWidth > head.clientWidth, countRight: count.getBoundingClientRect().right, headRight: head.getBoundingClientRect().right, title: title.textContent, titleOverflow: title.scrollWidth > title.clientWidth };
		});
		expect(bounds.overflow).toBe(false);
		expect(bounds.countRight).toBeLessThanOrEqual(bounds.headRight);
		expect(bounds.title).toBe(title);
		expect(bounds.titleOverflow).toBe(false);
	} finally {
		await browser.close();
	}
});

test("sheet save error stays readable inside a narrow title strip", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		const error = `Could not save: ${"unavailable".repeat(30)}`;
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-head"><span class="gx-sh-title-text">Critical infrastructure</span><span class="gx-toolbar-spacer"></span><span class="gx-sh-error" role="alert">${error}</span><span class="gx-sh-count">200 rows</span></div><div class="gx-sh-body"></div></div></div></body></html>`);
		const bounds = await page.evaluate(() => {
			const head = document.querySelector(".gx-sh-head")!;
			const error = document.querySelector(".gx-sh-error")!;
			const count = document.querySelector(".gx-sh-count")!;
			return { headRight: head.getBoundingClientRect().right, errorRight: error.getBoundingClientRect().right, countRight: count.getBoundingClientRect().right, text: error.textContent, width: document.documentElement.scrollWidth };
		});
		expect(bounds.text).toBe(error);
		expect(bounds.errorRight).toBeLessThanOrEqual(bounds.headRight);
		expect(bounds.countRight).toBeLessThanOrEqual(bounds.headRight);
		expect(bounds.width).toBeLessThanOrEqual(320);
	} finally {
		await browser.close();
	}
});

test("sheet header and filter rows stay joined when scrolling the table pane", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1024, height: 600 } });
		const rows = Array.from({ length: 60 }, (_, i) => `<tr><td>Asset ${i}</td><td>North</td></tr>`).join("");
		for (const size of [13, 18]) {
			await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}\n.gx-sh-sort { font-size: ${size}px !important; }</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"><section class="gx-sh-main"><div class="gx-table-wrap gx-sh-wrap"><table class="bp6-html-table bp6-html-table-condensed gx-table gx-sh-table"><thead><tr><th><button class="bp6-button gx-sh-sort">Title</button></th><th>Region</th></tr><tr class="gx-sh-filters"><th><input class="bp6-input" placeholder="Filter"></th><th><input class="bp6-input" placeholder="Filter"></th></tr></thead><tbody>${rows}</tbody></table></div></section></div></div></div></body></html>`);
			await page.locator(".gx-sh-wrap").evaluate((el) => { el.scrollTop = 300; });
			await page.evaluate(() => new Promise(requestAnimationFrame));
			const bounds = await page.evaluate(() => {
				const first = document.querySelector("thead tr:first-child th")!.getBoundingClientRect();
				const second = document.querySelector("thead tr:last-child th")!.getBoundingClientRect();
				const pane = document.querySelector(".gx-sh-wrap")!.getBoundingClientRect();
				return { firstTop: first.top, firstBottom: first.bottom, secondTop: second.top, paneTop: pane.top };
			});
			expect(bounds.firstTop).toBeCloseTo(bounds.paneTop, 1);
			expect(bounds.secondTop).toBeCloseTo(bounds.firstBottom, 1);
			await page.getByPlaceholder("Filter").first().fill("Asset");
			await expect(page.getByPlaceholder("Filter").first().inputValue()).resolves.toBe("Asset");
		}
	} finally {
		await browser.close();
	}
});

test("the no-match action remains inside the pane after horizontal table scrolling", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const width of [1280, 480, 320]) {
			await page.setViewportSize({ width, height: 720 });
			await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"><aside class="gx-sh-side"></aside><section class="gx-sh-main"><div class="gx-table-wrap gx-sh-wrap"><table class="bp6-html-table gx-table gx-sh-table" style="min-width:1800px"><thead><tr><th>Title</th><th>Region</th></tr></thead><tbody><tr class="gx-sh-nomatch"><td colspan="2"><div class="bp6-non-ideal-state"><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">No rows match</h4><div>Try another filter.</div></div><button class="bp6-button">Clear filters</button></div></td></tr></tbody></table></div></section></div></div></div></body></html>`);
			for (const fraction of [0, 0.5, 1]) {
				await page.locator(".gx-sh-wrap").evaluate((el, fraction) => { el.scrollLeft = (el.scrollWidth - el.clientWidth) * fraction; }, fraction);
				const bounds = await page.locator(".gx-sh-wrap").evaluate((el) => {
					const pane = el.getBoundingClientRect();
					const action = el.querySelector("button")!.getBoundingClientRect();
					const heading = el.querySelector("h4")!.getBoundingClientRect();
					return { paneLeft: pane.left, paneRight: pane.right, actionLeft: action.left, actionRight: action.right, headingLeft: heading.left, headingRight: heading.right, documentWidth: document.documentElement.scrollWidth };
				});
				expect(bounds.actionLeft).toBeGreaterThanOrEqual(bounds.paneLeft);
				expect(bounds.actionRight).toBeLessThanOrEqual(bounds.paneRight);
				expect(bounds.headingLeft).toBeGreaterThanOrEqual(bounds.paneLeft);
				expect(bounds.headingRight).toBeLessThanOrEqual(bounds.paneRight);
				expect(bounds.documentWidth).toBeLessThanOrEqual(width);
				await page.getByRole("button", { name: "Clear filters" }).click({ trial: true });
			}
		}
	} finally {
		await browser.close();
	}
});

test("sheet footer keeps actions on one line and wraps the action strip within the frame", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const selected of [false, true]) {
			for (const width of [1920, 1280, 1024, 900]) {
				await page.setViewportSize({ width, height: 800 });
				await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"></div>${footer(selected)}</div></div></body></html>`);
				const bounds = await page.evaluate(() => {
					const foot = document.querySelector(".gx-sh-foot") as HTMLElement;
					const body = document.querySelector(".gx-sh-body") as HTMLElement;
					const frame = document.querySelector(".gx-sh-frame") as HTMLElement;
					const rect = foot.getBoundingClientRect();
					return {
						height: rect.height,
						overflow: foot.scrollWidth > foot.clientWidth,
						bodyBottom: body.getBoundingClientRect().bottom,
						top: rect.top,
						bottom: rect.bottom,
						frameBottom: frame.getBoundingClientRect().bottom,
						buttons: [...foot.querySelectorAll("button")].map((button) => {
							const r = button.getBoundingClientRect();
							return { height: r.height, inside: r.left >= rect.left && r.right <= rect.right && r.top >= rect.top && r.bottom <= rect.bottom };
						}),
					};
				});
				expect(bounds.overflow).toBe(false);
				expect(bounds.bodyBottom).toBeCloseTo(bounds.top, 1);
				expect(bounds.bottom).toBeLessThanOrEqual(bounds.frameBottom);
				for (const button of bounds.buttons) {
					expect(button.height).toBe(30);
					expect(button.inside).toBe(true);
				}
				if (width === 1920) expect(bounds.height).toBe(48);
				if (width === 900) expect(bounds.height).toBeGreaterThan(48);
			}
		}
	} finally {
		await browser.close();
	}
});

test("long footer attribution stays within the narrow sheet frame", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 480 } });
		await page.setContent(`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"></div>${footer(true).replace("Alexandra Montgomery-Winchester", "A".repeat(300))}</div></div></body></html>`);
		const bounds = await page.evaluate(() => {
			const foot = document.querySelector(".gx-sh-foot")!.getBoundingClientRect();
			const editor = document.querySelector(".gx-sh-editor")!.getBoundingClientRect();
			return { footRight: foot.right, editorRight: editor.right, scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth };
		});
		expect(bounds.editorRight).toBeLessThanOrEqual(bounds.footRight);
		expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.viewport);
	} finally {
		await browser.close();
	}
});

test("sheet frame geometry and colors follow the shared Gotham workspace conventions", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.setContent(
			`<html class="bp6-dark"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark"><div class="gx-sh"><div class="gx-sh-frame"><div class="gx-sh-body"></div></div></div></body></html>`,
		);
		const colors = await page.evaluate(() => {
			const root = getComputedStyle(document.documentElement);
			const outerElement = document.querySelector(".gx-sh")!;
			const frameElement = document.querySelector(".gx-sh-frame")!;
			const outer = getComputedStyle(outerElement);
			const frame = getComputedStyle(frameElement);
			const outerBounds = outerElement.getBoundingClientRect();
			const frameBounds = frameElement.getBoundingClientRect();
			return {
				app: root.getPropertyValue("--gx-bg-app").trim(),
				panel: root.getPropertyValue("--gx-bg-panel").trim(),
				hover: root.getPropertyValue("--gx-bg-hover").trim(),
				outerBg: outer.backgroundColor,
				frameBg: frame.backgroundColor,
				frameBorder: frame.borderTopColor,
				outerBounds: { x: outerBounds.x, y: outerBounds.y, width: outerBounds.width, height: outerBounds.height },
				frameBounds: { x: frameBounds.x, y: frameBounds.y, width: frameBounds.width, height: frameBounds.height },
			};
		});
		const toRgb = (hex: string) => {
			const n = Number.parseInt(hex.slice(1), 16);
			return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
		};
		expect(colors.outerBg).toBe(toRgb(colors.app));
		expect(colors.frameBg).toBe(toRgb(colors.panel));
		expect(colors.frameBorder).toBe(toRgb(colors.hover));
		expect(colors.outerBounds).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
		expect(colors.frameBounds).toEqual({ x: 12, y: 12, width: 1256, height: 776 });
	} finally {
		await browser.close();
	}
});

test("title strip, tabs and footer stay inside the frame at large root font sizes", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		for (const size of [16, 24, 32]) {
			await page.setContent(
				`<html class="bp6-dark" style="font-size:${size}px"><head><style>${core}\n${shared}\n${sheets}</style></head><body class="bp6-dark" style="margin:0;height:100vh"><div class="gx-sh"><div class="gx-sh-frame">${bars}<div class="gx-sh-body"></div>${footer(true)}</div></div></body></html>`,
			);
			const m = await page.evaluate(() => {
				const frame = document.querySelector(".gx-sh-frame")!.getBoundingClientRect();
				const right = (selector: string) => Math.max(...Array.from(document.querySelectorAll(selector)).map((e) => e.getBoundingClientRect().right));
				const tabs = document.querySelector(".gx-sh-tabs .bp6-tabs")!;
				return {
					frameRight: frame.right,
					countRight: right(".gx-sh-count"),
					clearRight: right(".gx-sh-tabs > .bp6-button"),
					footRight: right(".gx-sh-foot .bp6-button"),
					clearHeight: document.querySelector(".gx-sh-tabs > .bp6-button")!.getBoundingClientRect().height,
					tabsOverflow: tabs.scrollWidth - tabs.clientWidth,
					docWidth: document.documentElement.scrollWidth,
				};
			});
			expect(m.countRight).toBeLessThanOrEqual(m.frameRight);
			expect(m.clearRight).toBeLessThanOrEqual(m.frameRight);
			expect(m.footRight).toBeLessThanOrEqual(m.frameRight);
			expect(m.clearHeight).toBeLessThanOrEqual(32);
			expect(m.tabsOverflow).toBe(0);
			expect(m.docWidth).toBe(1280);
		}
	} finally {
		await browser.close();
	}
});
