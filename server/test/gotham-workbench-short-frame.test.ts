import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";

const markup = `<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:200px"><div class="gx-wb-toolbar"></div><div class="gx-wb-body"><aside class="gx-wb-panel"><header class="gx-wb-panel-bar"><button class="gx-wb-icon">Close details</button></header><div class="gx-wb-entity">Case</div><div class="gx-wb-tabs">Checklist</div><div class="gx-wb-panel-scroll" style="min-height:100px">Requirements</div><footer class="gx-wb-foot"><button class="bp6-button bp6-intent-primary gx-wb-foot-cta">Move now</button></footer></aside></div></div></body></html>`;

const cssCache = new Map<string, Promise<string>>();
const css = (path: string) => {
	const cached = cssCache.get(path);
	if (cached) return cached;
	const pending = Bun.file(new URL(`../../${path}`, import.meta.url)).text();
	cssCache.set(path, pending);
	return pending;
};

let browser: Awaited<ReturnType<typeof chromium.launch>>;
let page: import("playwright").Page;
let baseStyles = "";
let reorderStyles = "";

beforeAll(async () => {
	const [bp, gotham, reorder] = await Promise.all([
		css("node_modules/@blueprintjs/core/lib/css/blueprint.css"),
		css("web/gotham/gotham.css"),
		css("web/gotham/workbench-reorder.css"),
	]);
	baseStyles = `${bp}\n${gotham}`;
	reorderStyles = `${baseStyles}\n${reorder}`;
	browser = await chromium.launch({ args: ["--disable-features=OverlayScrollbar"] });
	page = await browser.newPage({ viewport: { width: 800, height: 600 } });
}, 240_000);

afterAll(async () => {
	await browser?.close();
});

const mount = async (html: string, width: number, height: number, withReorder = false, forcedColors: "active" | "none" = "none") => {
	await page.emulateMedia({ forcedColors });
	await page.setViewportSize({ width, height });
	const styles = withReorder ? reorderStyles : baseStyles;
	await page.setContent(`<!doctype html><style>${styles}</style>${html}`);
};

test.each(["loading", "error"])("linked-filter %s keeps selected details and Close inside compact frames", async (state) => {
	const status = state === "loading" ? '<output class="gx-wb-pad">Loading linked objects</output>' : '<div class="bp6-non-ideal-state gx-wb-pad">Could not load linked objects</div>';
	await mount(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-body">${status}<aside class="gx-wb-panel"><header class="gx-wb-panel-bar"><button aria-label="Close details">Close</button></header></aside></div></div></body></html>`, 320, 640);
	for (const width of [320, 480]) {
		await page.setViewportSize({ width, height: 640 });
		const panel = await page.locator(".gx-wb-panel").boundingBox();
		const close = await page.getByRole("button", { name: "Close details" }).boundingBox();
		expect(panel && panel.x + panel.width).toBe(width);
		expect(close && close.x + close.width).toBeLessThanOrEqual(width);
	}
});

test("compact Workbench toolbar keeps full controls above a classic scrollbar", async () => {
	await mount(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-toolbar"><div style="width:1200px;flex:none"></div><button type="button" class="gx-wb-btn gx-bordered gx-wb-map">Map</button></div></div></body></html>`, 800, 704);
	const frame = await page.locator(".gx-wb-toolbar").evaluate((toolbar) => {
		toolbar.scrollLeft = toolbar.scrollWidth;
		const map = toolbar.querySelector(".gx-wb-map");
		if (!(map instanceof HTMLElement)) throw new Error("Missing Map tool");
		const toolbarBox = toolbar.getBoundingClientRect();
		const mapBox = map.getBoundingClientRect();
		const clipTop = toolbarBox.top + toolbar.clientTop;
		const clipBottom = clipTop + toolbar.clientHeight;
		return {
			height: toolbarBox.height,
			clientHeight: toolbar.clientHeight,
			mapTop: mapBox.top,
			mapBottom: mapBox.bottom,
			topHit: document.elementFromPoint(mapBox.left + mapBox.width / 2, mapBox.top + 1)?.closest(".gx-wb-map") === map,
			bottomHit: document.elementFromPoint(mapBox.left + mapBox.width / 2, mapBox.bottom - 1)?.closest(".gx-wb-map") === map,
			clipTop,
			clipBottom,
		};
	});
	expect(frame.height).toBe(46);
	expect(frame.clientHeight).toBeGreaterThanOrEqual(34);
	expect(frame.mapTop).toBeGreaterThanOrEqual(frame.clipTop);
	expect(frame.mapBottom).toBeLessThanOrEqual(frame.clipBottom);
	expect(frame.topHit).toBe(true);
	expect(frame.bottomHit).toBe(true);
	await page.setViewportSize({ width: 1504, height: 704 });
	expect(await page.locator(".gx-wb-toolbar").evaluate((toolbar) => toolbar.getBoundingClientRect().height)).toBe(38);
});

test("keeps the folded stage glyphs inside the board just above the short-height breakpoint", async () => {
	const folded = `<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:100vh"><div style="height:32px;flex:none"></div><div class="gx-wb-toolbar"></div><div class="gx-wb-body"><div class="gx-wb-columns"><fieldset class="gx-wb-col gx-folded"><button class="bp6-button bp6-minimal gx-wb-folded-strip" aria-label="Expand Intake"><span class="bp6-button-text"><svg width="16" height="16"></svg><span class="gx-wb-diamond" style="width:10px;height:10px"></span><span class="gx-wb-folded-title">Intake and application review</span><span class="bp6-tag gx-wb-tag">12</span></span></button></fieldset></div></div></div></body></html>`;
	for (const height of [121, 140, 200, 260, 280]) {
		await mount(folded, 320, height);
		const expand = page.getByRole("button", { name: "Expand Intake" });
		const bounds = await expand.evaluate((button) => {
			const column = button.closest(".gx-wb-col");
			if (!column) throw new Error("Missing folded stage");
			const selectors = [".gx-wb-diamond", ".gx-wb-folded-title", ".gx-wb-tag"];
			return { bottom: column.getBoundingClientRect().bottom, parts: selectors.map((selector) => {
				const part = button.querySelector(selector);
				if (!part) throw new Error(`Missing ${selector}`);
				return { display: getComputedStyle(part).display, bounds: part.getBoundingClientRect().toJSON() };
			}) };
		});
		expect(bounds.parts[0].bounds.height).toBeGreaterThan(0);
		expect(bounds.parts[0].bounds.bottom).toBeLessThanOrEqual(bounds.bottom);
		for (const part of bounds.parts.slice(1)) {
			if (height <= 260) expect(part.display).toBe("none");
			else {
				expect(part.display).not.toBe("none");
				expect(part.bounds.bottom).toBeLessThanOrEqual(bounds.bottom);
			}
		}
	}
});

test("short Workbench list lets rows scroll past its table heading", async () => {
	await mount(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb"><div style="height:32px;flex:none"></div><div class="gx-wb-toolbar"></div><div class="gx-wb-body"><div class="gx-wb-list"><table class="gx-wb-table"><thead><tr><th>Card</th></tr></thead><tbody><tr><td>Permit review</td></tr><tr><td>Records request</td></tr><tr><td>Site inspection</td></tr></tbody></table></div></div></div></body></html>`, 320, 100);
	const frame = await page.locator(".gx-wb-list").evaluate((list) => {
		list.scrollTop = list.scrollHeight;
		const header = list.querySelector("th");
		const lastCell = list.querySelector("tbody tr:last-child td");
		if (!(header instanceof HTMLElement) || !(lastCell instanceof HTMLElement)) throw new Error("Missing Workbench list rows");
		const listBox = list.getBoundingClientRect();
		const cellBox = lastCell.getBoundingClientRect();
		const x = Math.max(listBox.left + 1, Math.min(listBox.right - 1, cellBox.left + 30));
		const y = Math.max(listBox.top + 1, Math.min(listBox.bottom - 1, cellBox.top + cellBox.height / 2));
		return {
			headerPosition: getComputedStyle(header).position,
			cellVisible: cellBox.bottom > listBox.top && cellBox.top < listBox.bottom,
			cellHit: document.elementFromPoint(x, y)?.closest("td") === lastCell,
		};
	});
	expect(frame.headerPosition).toBe("static");
	expect(frame.cellVisible).toBe(true);
	expect(frame.cellHit).toBe(true);
	await page.setViewportSize({ width: 800, height: 600 });
	expect(await page.locator(".gx-wb-table th").evaluate((header) => getComputedStyle(header).position)).toBe("sticky");
});

test("short Workbench frame scrolls to its footer instead of clipping actions", async () => {
	await mount(markup, 320, 200);
	const pane = page.locator(".gx-wb-panel");
	expect(await pane.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
	await pane.evaluate((element) => { element.scrollTop = element.scrollHeight; });
	const action = page.getByRole("button", { name: "Move now" });
	const footer = await action.boundingBox();
	if (!footer) throw new Error("Missing footer action");
	expect(footer.y).toBeGreaterThanOrEqual(0);
	expect(footer.y + footer.height).toBeLessThanOrEqual(200);
	await page.keyboard.press("Tab");
	await page.keyboard.press("Tab");
	const ring = await action.evaluate((button) => {
		const panel = button.closest(".gx-wb-panel");
		if (!panel) throw new Error("Missing details pane");
		const style = getComputedStyle(button);
		return {
			focused: button.matches(":focus-visible"),
			style: style.outlineStyle,
			width: Number.parseFloat(style.outlineWidth),
			end: button.getBoundingClientRect().bottom + Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset),
			clip: panel.getBoundingClientRect().top + panel.clientHeight,
		};
	});
	expect(ring.focused).toBe(true);
	expect(ring.style).toBe("solid");
	expect(ring.width).toBe(2);
	expect(ring.end).toBeLessThanOrEqual(ring.clip);
	await action.click();
	await page.setViewportSize({ width: 800, height: 704 });
	expect(await pane.evaluate((element) => getComputedStyle(element).overflowY)).not.toBe("auto");
});

test("preserves Workbench drop-column highlight, toolbar dividers and pane boundaries in forced colors", async () => {
	await mount(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:400px"><div class="gx-wb-toolbar"><span class="gx-wb-sep"></span></div><div role="alert" class="gx-wb-save-error">Could not save board.</div><div class="gx-wb-body"><div class="gx-wb-columns"><fieldset class="gx-wb-col"></fieldset><fieldset class="gx-wb-col gx-drop"></fieldset></div><aside class="gx-wb-panel"><header class="gx-wb-panel-bar">Title</header><div class="gx-wb-entity">Entity</div><div class="gx-wb-tabs">Tabs</div><div class="gx-wb-panel-scroll">Body</div><footer class="gx-wb-foot">Footer</footer></aside></div></div></body></html>`, 800, 400, true, "active");
	const forced = await page.evaluate(() => {
		const [plain, drop] = [...document.querySelectorAll(".gx-wb-col")].map((el) => getComputedStyle(el));
		const sep = getComputedStyle(document.querySelector(".gx-wb-sep")!);
		const saveError = getComputedStyle(document.querySelector(".gx-wb-save-error")!);
		const panelBar = getComputedStyle(document.querySelector(".gx-wb-panel-bar")!);
		const tabs = getComputedStyle(document.querySelector(".gx-wb-tabs")!);
		return {
			plainBorder: plain.borderTopColor,
			dropBorder: drop.borderTopColor,
			dropOutlineStyle: drop.outlineStyle,
			dropOutlineWidth: drop.outlineWidth,
			sepBorderWidth: sep.borderLeftWidth,
			sepBorderStyle: sep.borderLeftStyle,
			saveErrorBorder: `${saveError.borderBottomWidth} ${saveError.borderBottomStyle}`,
			panelBarBorder: `${panelBar.borderBottomWidth} ${panelBar.borderBottomStyle}`,
			tabsBorder: `${tabs.borderBottomWidth} ${tabs.borderBottomStyle}`,
		};
	});
	expect(forced.dropOutlineStyle).toBe("solid");
	expect(forced.dropOutlineWidth).toBe("2px");
	expect(forced.dropBorder).not.toBe(forced.plainBorder);
	expect(forced.sepBorderWidth).toBe("1px");
	expect(forced.sepBorderStyle).toBe("solid");
	expect(forced.saveErrorBorder).toBe("1px solid");
	expect(forced.panelBarBorder).toBe("1px solid");
	expect(forced.tabsBorder).toBe("1px solid");
	await page.emulateMedia({ forcedColors: "none" });
	const normal = await page.evaluate(() => {
		const drop = getComputedStyle(document.querySelector(".gx-wb-col.gx-drop")!);
		const sep = getComputedStyle(document.querySelector(".gx-wb-sep")!);
		const saveError = getComputedStyle(document.querySelector(".gx-wb-save-error")!);
		const panelBar = getComputedStyle(document.querySelector(".gx-wb-panel-bar")!);
		const tabs = getComputedStyle(document.querySelector(".gx-wb-tabs")!);
		return {
			dropShadow: drop.boxShadow,
			dropOutlineStyle: drop.outlineStyle,
			sepBg: sep.backgroundColor,
			sepBorderWidth: sep.borderLeftWidth,
			saveErrorBorderWidth: saveError.borderBottomWidth,
			panelBarBorderWidth: panelBar.borderBottomWidth,
			tabsBorderWidth: tabs.borderBottomWidth,
		};
	});
	expect(normal.dropShadow).toContain("rgb(76, 144, 240)");
	expect(normal.dropOutlineStyle).toBe("none");
	expect(normal.sepBg).toBe("rgb(64, 72, 84)");
	expect(normal.sepBorderWidth).toBe("0px");
	expect(normal.saveErrorBorderWidth).toBe("0px");
	expect(normal.panelBarBorderWidth).toBe("0px");
	expect(normal.tabsBorderWidth).toBe("0px");
});

test("short Workbench frame with a wrapped save-error alert keeps Retry and selected details reachable", async () => {
	await mount(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:100px"><div class="gx-wb-toolbar"></div><div role="alert" class="gx-wb-save-error">Could not save board. Changes remain in this board. <button class="bp6-button bp6-small">Retry saving board</button></div><div class="gx-wb-body"><aside class="gx-wb-panel"><header class="gx-wb-panel-bar"><span>Case</span><button class="gx-wb-icon">Close details</button></header><div class="gx-wb-entity">Entity</div><div class="gx-wb-tabs">Tabs</div><div class="gx-wb-panel-scroll" style="min-height:60px">Requirements</div><footer class="gx-wb-foot"><button>Move now</button></footer></aside></div></div></body></html>`, 320, 100, true);
	const wb = page.locator(".gx-wb");
	const panel = page.locator(".gx-wb-panel");
	expect(await panel.evaluate((element) => element.clientHeight)).toBeGreaterThan(0);
	for (const name of ["Retry saving board", "Close details", "Move now"]) {
		const button = page.getByRole("button", { name });
		await button.scrollIntoViewIfNeeded();
		const box = await button.boundingBox();
		expect(box?.y).toBeGreaterThanOrEqual(0);
		expect(box && box.y + box.height).toBeLessThanOrEqual(101);
		await button.click();
	}
	await page.setViewportSize({ width: 800, height: 704 });
	expect(await wb.evaluate((element) => getComputedStyle(element).overflowY)).not.toBe("auto");
});

test("keeps Workbench detail-pane empty and error states below metadata tiles without overlap", async () => {
	await mount('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:100vh"><div class="gx-wb-toolbar"></div><div class="gx-wb-body"><aside class="gx-wb-panel"><header class="gx-wb-panel-bar">Title</header><div class="gx-wb-entity">Entity</div><div class="gx-wb-tabs">Tabs</div><div class="gx-wb-panel-scroll"><div class="gx-wb-tiles-wrap"><div class="bp6-card gx-wb-tiles"><div class="gx-wb-tile">Linked</div><div class="gx-wb-tile">Created</div><div class="gx-wb-tile-row">Priority and Assignee</div></div></div><div class="bp6-non-ideal-state gx-wb-pad"><div class="bp6-non-ideal-state-visual"><svg width="48" height="48"></svg></div><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">Could not load profile</h4></div><button type="button" class="bp6-button">Retry</button></div></div><footer class="gx-wb-foot"><button type="button" class="bp6-button gx-wb-foot-cta">Move</button></footer></aside></div></div></body></html>', 320, 320);
	const metrics = await page.evaluate(() => {
		const tiles = document.querySelector(".gx-wb-tiles-wrap");
		const visual = document.querySelector(".gx-wb-panel-scroll .bp6-non-ideal-state-visual");
		const scroll = document.querySelector(".gx-wb-panel-scroll");
		if (!tiles || !visual || !scroll) throw new Error("Missing detail-pane elements");
		return {
			tilesBottom: tiles.getBoundingClientRect().bottom,
			visualTop: visual.getBoundingClientRect().top,
			scrollBottom: scroll.getBoundingClientRect().bottom,
		};
	});
	expect(metrics.visualTop).toBeGreaterThanOrEqual(metrics.tilesBottom);
	const retry = page.getByRole("button", { name: "Retry", exact: true });
	await retry.scrollIntoViewIfNeeded();
	const retryBox = await retry.boundingBox();
	expect(retryBox && retryBox.y + retryBox.height).toBeLessThanOrEqual(metrics.scrollBottom + 1);
	await retry.click();
	await page.setViewportSize({ width: 800, height: 704 });
	const desktop = await page.evaluate(() => {
		const scroll = document.querySelector(".gx-wb-panel-scroll");
		if (!scroll) throw new Error("Missing detail scrollport");
		return { scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight };
	});
	expect(desktop.scrollHeight).toBeLessThanOrEqual(desktop.clientHeight);
});

test("keeps overflowing Workbench empty-state content reachable from the top", async () => {
	await mount('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:100vh"><div class="gx-wb-toolbar"></div><div class="gx-wb-body"><div class="bp6-non-ideal-state"><div class="bp6-non-ideal-state-visual"><svg width="48" height="48"></svg></div><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">No cards</h4><div>Cards track objects through intake, triage and review.</div></div><button type="button" class="bp6-button">Add card</button></div></div></div></body></html>', 320, 100);
	const state = page.locator(".bp6-non-ideal-state");
	const top = await state.evaluate((element) => {
		element.scrollTop = 0;
		return { viewport: element.getBoundingClientRect().top, visual: element.firstElementChild?.getBoundingClientRect().top };
	});
	expect(top.visual).toBeGreaterThanOrEqual(top.viewport);
	const action = page.getByRole("button", { name: "Add card", exact: true });
	await action.scrollIntoViewIfNeeded();
	await action.click();
	const box = await action.boundingBox();
	expect(box?.y).toBeGreaterThanOrEqual(0);
	expect(box && box.y + box.height).toBeLessThanOrEqual(101);
	await page.setViewportSize({ width: 800, height: 600 });
	const tall = await state.evaluate((element) => {
		element.scrollTop = 0;
		return { viewport: element.getBoundingClientRect().top, visual: element.firstElementChild?.getBoundingClientRect().top };
	});
	expect(tall.visual).toBeGreaterThan(tall.viewport + 100);
});

test("shows a keyboard focus ring on Workbench toolbar search in forced colors", async () => {
	await mount('<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb"><div class="gx-wb-toolbar"><div class="bp6-input-group gx-wb-search"><input class="bp6-input" aria-label="Search cards"></div></div></div></body></html>', 800, 400, false, "active");
	const search = page.getByRole("textbox", { name: "Search cards" });
	const state = () => search.evaluate((node) => {
		const { borderTopWidth, borderTopStyle, outlineStyle, outlineWidth, outlineOffset } = getComputedStyle(node);
		return { border: `${borderTopWidth} ${borderTopStyle}`, outline: [outlineStyle, outlineWidth, outlineOffset] };
	});
	const idle = await state();
	expect(idle.border).toBe("1px solid");
	expect(idle.outline[0]).toBe("none");
	await page.keyboard.press("Tab");
	expect(await search.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
	expect((await state()).outline).toEqual(["solid", "2px", "-2px"]);
	await page.emulateMedia({ forcedColors: "none" });
	const normal = await state();
	expect(normal.border).toBe("0px none");
	expect(normal.outline[0]).toBe("none");
});

test("keeps Workbench toolbar button and list row keyboard rings inside their scrollports", async () => {
	await mount(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-wb" style="height:400px"><div class="gx-wb-toolbar"><button type="button" class="bp6-button bp6-minimal gx-wb-tool">Add</button><button type="button" class="bp6-button bp6-minimal gx-wb-btn gx-bordered">Priority</button><button type="button" class="bp6-button bp6-minimal gx-wb-btn gx-bordered gx-wb-map">Map</button></div><div class="gx-wb-body"><div class="gx-wb-list"><table class="gx-wb-table"><thead><tr><th>Card</th></tr></thead><tbody><tr tabindex="0" class="gx-on"><td>#1 / Permit review</td></tr></tbody></table></div></div></div></body></html>`, 800, 400);
	for (const [selector, container] of [
		[".gx-wb-toolbar .gx-wb-tool", ".gx-wb-toolbar"],
		[".gx-wb-toolbar .gx-bordered", ".gx-wb-toolbar"],
		[".gx-wb-toolbar .gx-wb-map", ".gx-wb-toolbar"],
		[".gx-wb-list tbody tr", ".gx-wb-list"],
	] as const) {
		await page.keyboard.press("Tab");
		const ring = await page.locator(selector).first().evaluate((element, parentSelector) => {
			const parent = element.closest(parentSelector);
			if (!parent) throw new Error(`Missing container ${parentSelector}`);
			const style = getComputedStyle(element);
			const width = Number.parseFloat(style.outlineWidth) || 0;
			const offset = Number.parseFloat(style.outlineOffset) || 0;
			const rect = element.getBoundingClientRect();
			const clip = parent.getBoundingClientRect();
			return {
				focused: element.matches(":focus-visible"),
				outlineStyle: style.outlineStyle,
				width,
				top: rect.top - width - offset,
				bottom: rect.bottom + width + offset,
				left: rect.left - width - offset,
				right: rect.right + width + offset,
				clipTop: clip.top,
				clipBottom: clip.bottom,
				clipLeft: clip.left,
				clipRight: clip.right,
			};
		}, container);
		expect(ring.focused).toBe(true);
		expect(ring.outlineStyle).toBe("solid");
		expect(ring.width).toBeGreaterThanOrEqual(2);
		expect(ring.top).toBeGreaterThanOrEqual(ring.clipTop);
		expect(ring.bottom).toBeLessThanOrEqual(ring.clipBottom);
		expect(ring.left).toBeGreaterThanOrEqual(ring.clipLeft);
		expect(ring.right).toBeLessThanOrEqual(ring.clipRight);
	}
});
