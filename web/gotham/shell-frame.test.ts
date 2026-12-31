import { expect, test } from "bun:test";
import { chromium } from "playwright";

const style = await Bun.file(`${import.meta.dir}/gotham.css`).text();
const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
const target = (label: string) => `<span class="bp6-popover-target"><button class="bp6-button bp6-minimal gx-bar-menu">${label}</button></span>`;
const iconTarget = (label: string) => `<span class="bp6-popover-target"><button aria-label="${label}" class="bp6-button bp6-minimal gx-bar-menu gx-bar-icon"><svg width="16" height="16"></svg></button></span>`;
const menuRows = (count: number) => Array.from({ length: count }, (_, i) => `<li><button class="bp6-menu-item">Item ${i + 1}</button></li>`).join("");

test("short launcher popover keeps its last item reachable", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1024, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style>
		<div style="position: absolute; top: 32px"><ul class="bp6-menu gx-launcher-menu">${menuRows(18)}</ul></div></body></html>`);
		const menu = page.locator(".gx-launcher-menu");
		const bounds = await menu.boundingBox();
		if (!bounds) throw new Error("Missing launcher menu");
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(400);
		await page.getByRole("button", { name: "Item 18", exact: true }).focus();
		expect(await menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});

test("short quick actions menu keeps its last application reachable", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1024, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><div style="position:absolute;top:31px"><ul class="bp6-menu gx-quick-menu">${menuRows(18)}</ul></div></body></html>`);
		const menu = page.locator(".gx-quick-menu");
		const bounds = await menu.boundingBox();
		if (!bounds) throw new Error("Missing quick actions menu");
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(400);
		await page.getByRole("button", { name: "Item 18", exact: true }).focus();
		expect(await menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});

test("share grants list keeps long principals and final action inside a small viewport", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 220 } });
		const principals = Array.from({ length: 20 }, (_, i) => `<li><a role="menuitem" tabindex="0" class="bp6-menu-item"><span class="bp6-fill">Person ${i} ${"W".repeat(100)}</span><span class="bp6-menu-item-label">viewer</span></a></li>`).join("");
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><div style="position:absolute;top:31px"><ul class="bp6-menu gx-shell-menu gx-share-list-frame">${principals}<li><a role="menuitem" href="#sharing" class="bp6-menu-item">Manage sharing in Compass</a></li></ul></div></body></html>`);
		const menu = page.locator(".gx-share-list-frame");
		const bounds = await menu.boundingBox();
		if (!bounds) throw new Error("Missing Share grants list");
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(220);
		expect(await menu.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(Math.ceil(bounds.width));
		expect(await menu.getByRole("menuitem").first().textContent()).toContain(`Person 0 ${"W".repeat(100)}`);
		const last = menu.getByRole("menuitem").last();
		await last.focus();
		expect(await menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		const finalBounds = await last.boundingBox();
		if (!finalBounds) throw new Error("Missing final Share action");
		expect(finalBounds.y).toBeGreaterThanOrEqual(bounds.y);
		expect(finalBounds.y + finalBounds.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
	} finally {
		await browser.close();
	}
});

test("short app menu keeps its last item reachable", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1024, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><div style="position:absolute;top:31px"><ul class="bp6-menu gx-app-menu">${menuRows(18)}</ul></div></body></html>`);
		const menu = page.locator(".gx-app-menu");
		const bounds = await menu.boundingBox();
		if (!bounds) throw new Error("Missing app menu");
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(400);
		await page.getByRole("button", { name: "Item 18", exact: true }).focus();
		expect(await menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});

test("short file dialog keeps footer controls above the viewport edge", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 390, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style>
		<div class="bp6-dialog-container"><div role="dialog" class="bp6-dialog gx-file-dialog">
		<div class="bp6-dialog-header">Move graph</div>
		<div class="bp6-dialog-body bp6-dialog-body-scroll-container"><input placeholder="Search folders"><div class="gx-file-list"><ul class="bp6-menu">${menuRows(18)}</ul></div></div>
		<div class="bp6-dialog-footer"><button class="bp6-button">Move here</button></div>
		</div></div></body></html>`);
		const dialog = await page.getByRole("dialog").boundingBox();
		const footer = await page.locator(".bp6-dialog-footer").boundingBox();
		if (!dialog || !footer) throw new Error("Missing dialog frame");
		expect(dialog.x).toBeGreaterThanOrEqual(8);
		expect(dialog.x + dialog.width).toBeLessThanOrEqual(382);
		expect(footer.y + footer.height).toBeLessThanOrEqual(400);
		await page.getByRole("button", { name: "Item 18", exact: true }).focus();
		expect(await page.locator(".gx-file-list").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});

test("tiny file dialog preserves header and footer while the body scrolls", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 120 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><div class="bp6-dialog-container"><div role="dialog" class="bp6-dialog gx-file-dialog"><div class="bp6-dialog-header"><h2 class="bp6-heading">Move graph</h2><button aria-label="Close" class="bp6-button bp6-minimal bp6-dialog-close-button">x</button></div><div class="bp6-dialog-body"><input placeholder="Search folders"><div class="gx-file-list"><ul class="bp6-menu">${menuRows(18)}</ul></div></div><div class="bp6-dialog-footer"><button class="bp6-button">Cancel</button><button class="bp6-button">Move here</button></div></div></div></body></html>`);
		for (const height of [120, 150, 400]) {
			await page.setViewportSize({ width: 320, height });
			const dialog = await page.getByRole("dialog").boundingBox();
			if (!dialog) throw new Error("Missing tiny dialog");
			expect(dialog.y).toBeGreaterThanOrEqual(8);
			expect(dialog.y + dialog.height).toBeLessThanOrEqual(height - 8);
			for (const name of ["Close", "Cancel", "Move here"]) {
				const button = await page.getByRole("button", { name, exact: true }).boundingBox();
				if (!button) throw new Error(`Missing ${name}`);
				expect(button.y).toBeGreaterThanOrEqual(dialog.y);
				expect(button.y + button.height).toBeLessThanOrEqual(dialog.y + dialog.height);
			}
			const body = page.locator(".bp6-dialog-body");
			if (height <= 150) expect(await body.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
			else expect(await body.evaluate((element) => getComputedStyle(element).marginTop)).toBe("16px");
		}
	} finally {
		await browser.close();
	}
});

test("file dialog keeps boundary and input focus visible in forced colors", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 390, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><div class="bp6-dialog-container"><div role="dialog" class="bp6-dialog gx-file-dialog"><div class="bp6-dialog-header"><h2 class="bp6-heading">Open graph</h2></div><div class="bp6-dialog-body"><div class="bp6-input-group"><input aria-label="Search by name" class="bp6-input"></div><div class="gx-file-list">No items</div></div></div></div></body></html>`);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await page.getByRole("textbox").focus();
			const frame = await page.getByRole("dialog").evaluate((element) => {
				const css = getComputedStyle(element);
				return { border: css.borderTopWidth, outline: css.outlineWidth, outlineStyle: css.outlineStyle };
			});
			expect(frame.border !== "0px" || (frame.outline !== "0px" && frame.outlineStyle !== "none")).toBe(true);
			const input = await page.getByRole("textbox").evaluate((element) => {
				const css = getComputedStyle(element);
				return { outline: css.outlineStyle, color: css.outlineColor, background: css.backgroundColor };
			});
			expect(input.outline).not.toBe("none");
			expect(input.color).not.toBe(input.background);
		}
	} finally {
		await browser.close();
	}
});

test("file dialog keeps close control visible with a long heading", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 390, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style>
		<div class="bp6-dialog-container"><div role="dialog" class="bp6-dialog gx-file-dialog"><div class="bp6-dialog-header"><span class="bp6-icon">I</span><h2 class="bp6-heading">Move ${"W".repeat(180)}</h2><button aria-label="Close" class="bp6-button bp6-minimal bp6-dialog-close-button">x</button></div><div class="bp6-dialog-body"></div></div></div></body></html>`);
		const close = await page.getByRole("button", { name: "Close" }).boundingBox();
		if (!close) throw new Error("Missing close button");
		expect(close.x).toBeGreaterThanOrEqual(0);
		expect(close.x + close.width).toBeLessThanOrEqual(390);
	} finally {
		await browser.close();
	}
});

test("gaia and chat bars use the compact search from the public frames", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1604, height: 821 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><header class="gx-bar gx-bar-gaia"><form class="gx-bar-search"></form></header><header class="gx-bar gx-bar-chat"><form class="gx-bar-search"></form></header><header class="gx-bar gx-bar-graph"><form class="gx-bar-search"></form></header></body></html>`);
		const [gaia, chat, graph] = await page.locator(".gx-bar-search").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
		expect(gaia).toMatchObject({ width: 120, height: 20, y: 4.5 });
		expect(chat).toMatchObject({ width: 120, height: 20, y: 36.5 });
		expect(graph).toMatchObject({ width: 140, height: 24 });
	} finally {
		await browser.close();
	}
});

test("disabled app placeholder permits reaching settings in a short window", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 160 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><div class="gx-shell"><header class="gx-bar"></header><main class="gx-main"><div class="bp6-non-ideal-state gx-disabled-app"><div style="height:50px">Icon</div><div><h4 class="bp6-heading">This app is turned off</h4><p>Ask an admin to turn it on.</p></div><a class="bp6-button" href="/workspace/gotham-settings">Gotham settings</a></div></main></div></body></html>`);
		const action = page.getByRole("link", { name: "Gotham settings" });
		await action.focus();
		const bounds = await action.boundingBox();
		if (!bounds) throw new Error("Missing settings action");
		expect(bounds.y).toBeGreaterThanOrEqual(32);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(160);
	} finally {
		await browser.close();
	}
});

test("narrow bar permits scrolling to search without keyboard focus", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 480, height: 704 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style>
		<div class="gx-shell"><header class="gx-bar">
		${target("Applications")}<span class="gx-bar-divider"></span>${target("Inbox")}
		<span class="gx-bar-divider"></span><div class="gx-bar-seg gx-bar-artifact">
		<span class="gx-artifact-icon">G</span><span class="gx-artifact-title">${"W".repeat(120)}</span>${target("Actions")}</div>
		<span class="gx-bar-divider"></span><div class="gx-bar-seg gx-bar-status">Status</div><span class="gx-bar-divider"></span>
		<nav class="gx-bar-menus">${["File", "Edit", "View", "Insert", "Selection", "Support"].map(target).join("")}</nav>
		<span class="gx-bar-spacer"></span>${iconTarget("Quick actions")}${iconTarget("Recent activity")}
		<span class="gx-share-target bp6-popover-target"><button class="bp6-button bp6-minimal gx-bar-menu gx-bar-share">Share 12</button></span>
		<form class="gx-bar-search"><input aria-label="Search" /></form>
		</header><main class="gx-main"></main></div></body></html>`);
		const bar = page.locator(".gx-bar");
		expect(await bar.evaluate((el) => getComputedStyle(el).overflowX)).toBe("auto");
		await page.mouse.move(420, 15);
		await page.mouse.wheel(600, 0);
		await bar.evaluate((el) => {
			if (el.scrollLeft > 0) return;
			return new Promise<void>((resolve) => el.addEventListener("scroll", () => resolve(), { once: true }));
		});
		const search = await page.locator(".gx-bar-search").boundingBox();
		if (!search) throw new Error("Missing search");
		expect(search.x).toBeGreaterThanOrEqual(0);
		expect(search.x + search.width).toBeLessThanOrEqual(480);
	} finally {
		await browser.close();
	}
});

test("long compass breadcrumbs permit horizontal wheel scrolling to the parent link", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1158, height: 704 } });
		const crumbs = Array.from({ length: 6 }, (_, i) => `<span class="gx-artifact-crumb"><a href="/folder/${i}">Folder-${i}-${"W".repeat(16)}</a></span>`).join("");
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style><header class="gx-bar"><div class="gx-bar-seg gx-bar-artifact"><nav class="gx-artifact-crumbs">${crumbs}</nav><span class="gx-artifact-title">Graph</span></div></header></body></html>`);
		const nav = page.locator(".gx-artifact-crumbs");
		expect(await nav.evaluate((el) => getComputedStyle(el).overflowX)).toBe("auto");
		const navBounds = await nav.boundingBox();
		if (!navBounds) throw new Error("Missing breadcrumbs");
		await page.mouse.move(navBounds.x + 20, navBounds.y + 8);
		await page.mouse.wheel(5000, 0);
		await nav.evaluate((el) => {
			if (el.scrollLeft > 0) return;
			return new Promise<void>((resolve) => el.addEventListener("scroll", () => resolve(), { once: true }));
		});
		const parent = await page.getByRole("link", { name: /^Folder-5-/ }).boundingBox();
		if (!parent) throw new Error("Missing parent folder link");
		expect(parent.x).toBeGreaterThanOrEqual(navBounds.x);
		expect(parent.x + parent.width).toBeLessThanOrEqual(navBounds.x + navBounds.width + 1);
	} finally {
		await browser.close();
	}
});

test("long artifact names leave room for menus and search", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1158, height: 704 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style>
		<div class="gx-shell"><header class="gx-bar">
		${target("Applications")}<span class="gx-bar-divider"></span>${target("Inbox")}
		<span class="gx-bar-divider"></span><div class="gx-bar-seg gx-bar-artifact">
		<span class="gx-artifact-icon">G</span><nav class="gx-artifact-crumbs"><span class="gx-artifact-crumb">${"W".repeat(100)}</span></nav>
		<span class="gx-artifact-title">${"W".repeat(160)}</span>${target("Actions")}</div>
		<span class="gx-bar-divider"></span><div class="gx-bar-seg gx-bar-status">Status</div><span class="gx-bar-divider"></span>
		<nav class="gx-bar-menus">${["File", "Edit", "View", "Insert", "Selection", "Support"].map(target).join("")}</nav>
		<span class="gx-bar-spacer"></span>${iconTarget("Quick actions")}${iconTarget("Recent activity")}
		<span class="gx-share-target bp6-popover-target"><button class="bp6-button bp6-minimal gx-bar-menu gx-bar-share">Share 12</button></span>
		<form class="gx-bar-search"><input aria-label="Search" /></form>
		</header><main class="gx-main"></main></div></body></html>`);
		const frame = await page.locator(".gx-bar").evaluate((el) => {
			const { backgroundColor, borderBottomColor, borderBottomWidth } = getComputedStyle(el);
			return { backgroundColor, borderBottomColor, borderBottomWidth };
		});
		expect(frame).toEqual({ backgroundColor: "rgb(17, 20, 24)", borderBottomColor: "rgb(37, 42, 49)", borderBottomWidth: "1px" });
		for (const width of [1158, 1024]) {
			await page.setViewportSize({ width, height: 704 });
			const menus = await page.locator(".gx-bar-menus").evaluate((nav) => ({ visible: nav.clientWidth, full: nav.scrollWidth, overflow: getComputedStyle(nav).overflowX }));
			if (width > 1100) expect(menus.visible).toBe(menus.full);
			else {
				expect(menus.overflow).toBe("auto");
				expect(menus.visible).toBeLessThan(menus.full);
				const strip = await page.locator(".gx-bar-menus").boundingBox();
				if (!strip) throw new Error("Missing medium-width menu strip");
				await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2);
				await page.mouse.wheel(1000, 0);
				await page.waitForFunction(() => {
					const nav = document.querySelector(".gx-bar-menus");
					return nav && nav.scrollLeft >= nav.scrollWidth - nav.clientWidth - 1;
				});
				const last = await page.getByRole("button", { name: "Support", exact: true }).boundingBox();
				if (!last) throw new Error("Missing final menu item");
				expect(last.x).toBeGreaterThanOrEqual(strip.x);
				expect(last.x + last.width).toBeLessThanOrEqual(strip.x + strip.width + 1);
			}
			const search = await page.locator(".gx-bar-search").boundingBox();
			expect(search?.width).toBe(140);
			expect((search?.x ?? width) + 140).toBeLessThanOrEqual(width);
			expect(await page.locator(".gx-main").evaluate((el) => el.getBoundingClientRect().top)).toBe(32);
		}
		await page.setViewportSize({ width: 800, height: 704 });
		const nav = page.locator(".gx-bar-menus");
		expect(await nav.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		await page.getByRole("button", { name: "Support", exact: true }).focus();
		const last = await page.getByRole("button", { name: "Support", exact: true }).boundingBox();
		const strip = await nav.boundingBox();
		expect(last?.x).toBeGreaterThanOrEqual(strip?.x ?? 0);
		expect((last?.x ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual((strip?.x ?? 0) + (strip?.width ?? 0) + 1);
		const share = await page.getByRole("button", { name: "Share 12", exact: true }).boundingBox();
		const search = await page.locator(".gx-bar-search").boundingBox();
		expect(share).not.toBeNull();
		expect(search).not.toBeNull();
		if (!share || !search || !strip) throw new Error("Missing app bar controls");
		expect(share.x).toBeGreaterThanOrEqual(strip.x + strip.width);
		expect(share.x + share.width).toBeLessThanOrEqual(search.x);
		expect(search.x + search.width).toBeLessThanOrEqual(800);
	} finally {
		await browser.close();
	}
});

test("short open dialog failure keeps its visual and retry inside the result list", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 220 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>${blueprint}\n${style}</style>
		<div class="bp6-dialog-container"><div role="dialog" class="bp6-dialog gx-file-dialog"><div class="bp6-dialog-header"><h2 class="bp6-heading">Open graph</h2></div>
		<div class="bp6-dialog-body"><div class="bp6-input-group"><input class="bp6-input" placeholder="Search by name"></div><div class="gx-file-list"><div class="bp6-non-ideal-state"><div class="bp6-non-ideal-state-visual" style="font-size:48px;line-height:0"><svg width="48" height="48"></svg></div><div class="bp6-non-ideal-state-text"><h4 class="bp6-heading">Could not load items</h4><div>Compass returned 503</div></div><button class="bp6-button">Retry</button></div></div></div></div></div></body></html>`);
		const list = page.locator(".gx-file-list");
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		const dialog = await page.getByRole("dialog").boundingBox();
		const listBounds = await list.boundingBox();
		const visual = await page.locator(".bp6-non-ideal-state-visual").boundingBox();
		if (!dialog || !listBounds || !visual) throw new Error("Missing Open dialog failure frame");
		expect(dialog.y + dialog.height).toBeLessThanOrEqual(220);
		expect(await list.evaluate((element) => element.scrollTop)).toBe(0);
		expect(visual.y).toBeGreaterThanOrEqual(listBounds.y);
		await retry.focus();
		const retryBounds = await retry.boundingBox();
		if (!retryBounds) throw new Error("Missing Retry");
		expect(retryBounds.y).toBeGreaterThanOrEqual(listBounds.y);
		expect(retryBounds.y + retryBounds.height).toBeLessThanOrEqual(listBounds.y + listBounds.height + 1);
	} finally {
		await browser.close();
	}
});
