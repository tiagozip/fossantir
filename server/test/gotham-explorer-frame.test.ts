import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Browser } from "playwright-core";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_explorer_frame", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "explorer-frame-test-pass",
	});
	cookie = (await login(server.origin, "admin", "explorer-frame-test-pass")).cookie;
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

test("keeps the Explorer home frame wide and search groups aligned", async () => {
	const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const loadedFonts = await page.evaluate(async () => {
			await document.fonts.ready;
			return Promise.all([400, 600, 700].map(async (weight) => (await document.fonts.load(`${weight} 14px source-sans-pro`)).length));
		});
		expect(loadedFonts).toEqual([1, 1, 1]);
		const rect = async (selector: string) => {
			const bounds = await page.locator(selector).boundingBox();
			if (!bounds) throw new Error(`Missing Explorer frame: ${selector}`);
			return bounds;
		};
		const top = await rect(".gx-oe-top-inner");
		const body = await rect(".gx-oe-body");
		const nav = await rect(".gx-oe-nav");
		const main = await rect(".gx-oe-main");
		expect(top.x).toBe(110);
		expect(top.width).toBe(1700);
		expect(body.x).toBe(top.x);
		expect(body.width).toBe(top.width);
		expect(nav.width).toBe(270);
		expect(main.x - nav.x - nav.width).toBe(30);
		await page.getByRole("textbox", { name: "Search objects", exact: true }).fill("airport");
		await page.getByRole("textbox", { name: "Search objects", exact: true }).press("Enter");
		expect((await rect(".gx-oe-body")).x).toBe(top.x);
		expect((await rect(".gx-oe-nav")).width).toBe(nav.width);
		await page.setViewportSize({ width: 1280, height: 720 });
		expect((await rect(".gx-oe-top-inner")).width).toBe(1232);
		expect((await rect(".gx-oe-body")).x).toBe(24);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
		await page.setViewportSize({ width: 480, height: 653 });
		const narrowFrame = async () => {
			expect((await rect(".gx-oe-nav")).width).toBe(432);
			expect((await rect(".gx-oe-main")).x).toBe(24);
			expect(await page.locator(".gx-oe-grid").first().evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length)).toBe(1);
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(480);
			expect(await page.locator(".gx-oe").evaluate((pane) => pane.scrollWidth)).toBe(480);
		};
		await narrowFrame();
		await page.getByRole("textbox", { name: "Search objects", exact: true }).fill("");
		await page.getByRole("textbox", { name: "Search objects", exact: true }).press("Enter");
		await narrowFrame();
		expect((await page.locator(".gx-oe-card").first().boundingBox())?.width).toBeGreaterThan(200);
		for (const width of [480, 320]) {
			await page.setViewportSize({ width, height: 653 });
			await page.getByRole("button", { name: "Search scope", exact: true }).click();
			const menu = page.locator(".bp6-popover-content .bp6-menu");
			await menu.waitFor();
			const menuBounds = await menu.boundingBox();
			if (!menuBounds) throw new Error(`Missing search scope menu at ${width}px`);
			expect(menuBounds.x).toBeGreaterThanOrEqual(0);
			expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(width);
			expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(653);
			await page.keyboard.press("Escape");
		}
		await page.setViewportSize({ width: 320, height: 480 });
		await page.getByRole("button", { name: "Preview object type" }).first().click();
		const preview = page.locator(".gx-oe-pv");
		await preview.waitFor();
		await preview.evaluate(async (pane) => {
			const overlay = pane.closest(".bp6-popover");
			await Promise.allSettled(overlay?.getAnimations().map((animation) => animation.finished) ?? []);
		});
		const previewBounds = await preview.boundingBox();
		if (!previewBounds) throw new Error("Missing type preview at 320px");
		expect(previewBounds.x).toBeGreaterThanOrEqual(0);
		expect(previewBounds.x + previewBounds.width).toBeLessThanOrEqual(320);
		expect(previewBounds.y).toBeGreaterThanOrEqual(0);
		expect(previewBounds.y + previewBounds.height).toBeLessThanOrEqual(480);
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
}, 240_000);

test("gives per-type exploration a narrow filter rail and matching canvas surface", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().click();
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.evaluate(async () => {
			await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 14px source-sans-pro`)));
			await document.fonts.ready;
		});
		const rail = await page.getByRole("complementary", { name: "Object types and filters" }).boundingBox();
		const results = page.locator(".gx-explorer > .gx-results");
		const canvas = await results.boundingBox();
		const filterPath = await page.getByRole("complementary", { name: "Filter path and links" }).boundingBox();
		if (!rail || !canvas || !filterPath) throw new Error("Missing exploration panes");
		expect(rail.width).toBe(195);
		expect(canvas.x).toBe(rail.x + rail.width);
		expect(canvas.x + canvas.width).toBe(filterPath.x);
		expect(filterPath.x).toBe(969);
		expect(filterPath.x + filterPath.width).toBe(1161);
		const railFit = await page.evaluate(() => {
			const rail = document.querySelector<HTMLElement>(".gx-property-rail");
			const list = document.querySelector<HTMLElement>(".gx-type-list");
			const row = list?.querySelector<HTMLElement>(".gx-type-row");
			const count = row?.querySelector<HTMLElement>(".gx-muted");
			if (!rail || !list || !row || !count) return null;
			return {
				railOverflow: rail.scrollWidth - rail.clientWidth,
				listOverflow: list.scrollWidth - list.clientWidth,
				rowOverflow: row.getBoundingClientRect().width - list.clientWidth,
				countInside: list.getBoundingClientRect().left + list.clientWidth - count.getBoundingClientRect().right,
				boxSizing: getComputedStyle(row).boxSizing,
			};
		});
		if (!railFit) throw new Error("Missing property rail rows");
		expect(railFit.railOverflow).toBe(0);
		expect(railFit.listOverflow).toBe(0);
		expect(railFit.rowOverflow).toBeLessThanOrEqual(0);
		expect(railFit.countInside).toBeGreaterThanOrEqual(10);
		expect(railFit.boxSizing).toBe("border-box");
		const pathSurface = await page.locator(".gx-explorer > .gx-xp").evaluate((pane) => ({
			background: getComputedStyle(pane).backgroundColor,
			borderLeft: getComputedStyle(pane).borderLeftColor,
			borderRight: getComputedStyle(pane).borderRightWidth,
			shadow: getComputedStyle(pane).boxShadow,
		}));
		expect(pathSurface.background).toBe("rgb(37, 42, 49)");
		expect(pathSurface.borderLeft).toBe("rgb(18, 20, 24)");
		expect(pathSurface.borderRight).toBe("0px");
		expect(pathSurface.shadow).toBe("none");
		const footSeparator = await page.locator(".gx-explorer .gx-explorer-results-foot").evaluate((foot) => {
			const box = foot.getBoundingClientRect();
			return { background: getComputedStyle(foot).backgroundImage, top: Math.round(box.top) };
		});
		expect(footSeparator.background).toContain("rgb(52, 57, 63)");
		expect(footSeparator.background).toContain("26px");
		expect(footSeparator.background).toContain("28px");
		expect(await results.evaluate((pane) => getComputedStyle(pane).backgroundColor)).toBe("rgb(37, 42, 49)");
		const titleBounds = await page.locator(".gx-explorer .gx-object-title").boundingBox();
		const tabBounds = await page.locator(".gx-explorer .gx-inline-tabs").boundingBox();
		const toolbarBounds = await page.locator(".gx-explorer .gx-toolbar").boundingBox();
		if (!titleBounds || !tabBounds || !toolbarBounds) throw new Error("Missing Explorer command rows");
		expect(toolbarBounds.height).toBe(60);
		expect(tabBounds.y).toBe(toolbarBounds.y + 30);
		expect(titleBounds.y + titleBounds.height).toBeLessThanOrEqual(tabBounds.y);
		const countTag = page.locator(".gx-explorer .gx-toolbar > .bp6-tag");
		for (const width of [1161, 720, 480]) {
			await page.setViewportSize({ width, height: 653 });
			const toolbar = await page.locator(".gx-explorer .gx-toolbar").evaluate((bar) => ({ client: bar.clientHeight, scroll: bar.scrollHeight, top: bar.getBoundingClientRect().top }));
			expect(toolbar.scroll).toBeLessThanOrEqual(toolbar.client + 1);
			const tag = await countTag.boundingBox();
			if (!tag) throw new Error(`Missing Explorer results count at ${width}px`);
			expect(tag.height).toBeLessThanOrEqual(30);
			expect(tag.y - toolbar.top).toBeLessThan(30);
			expect(await countTag.evaluate((tag) => tag.scrollWidth <= tag.clientWidth + 1)).toBe(true);
		}
		await page.setViewportSize({ width: 480, height: 360 });
		const facetScroller = await page.locator(".gx-explorer .gx-panel-scroll").boundingBox();
		if (!facetScroller) throw new Error("Missing facet scroller");
		expect(facetScroller.height).toBeGreaterThanOrEqual(100);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(480);
		await page.setViewportSize({ width: 480, height: 160 });
		const tinyFacet = await page.locator(".gx-explorer .gx-panel-scroll").boundingBox();
		if (!tinyFacet) throw new Error("Missing tiny-height facet scroller");
		expect(tinyFacet.height).toBeGreaterThanOrEqual(100);
		await page.locator(".gx-explorer > .gx-panel-left").evaluate((pane) => pane.scrollTo({ top: pane.scrollHeight }));
		const reachableFacet = await page.locator(".gx-explorer .gx-panel-scroll").boundingBox();
		if (!reachableFacet) throw new Error("Missing reachable facet scroller");
		expect(reachableFacet.y + reachableFacet.height).toBeLessThanOrEqual(160);
		const explorer = page.locator(".gx-explorer");
		for (const width of [480, 626, 627]) {
			await page.setViewportSize({ width, height: 480 });
			const paneBounds = await results.boundingBox();
			if (!paneBounds) throw new Error("Missing responsive Results pane");
			expect(paneBounds.width).toBeGreaterThanOrEqual(240);
			expect(await explorer.evaluate((pane) => pane.scrollWidth)).toBe(Math.max(width, 627));
		}
		await page.setViewportSize({ width: 320, height: 480 });
		const widths = await explorer.evaluate((pane) => ({ client: pane.clientWidth, scroll: pane.scrollWidth }));
		expect(widths.client).toBe(320);
		expect(widths.scroll).toBe(195 + 240 + 192);
		await explorer.evaluate((pane) => pane.scrollTo({ left: pane.scrollWidth }));
		const pathBounds = await page.getByRole("complementary", { name: "Filter path and links" }).boundingBox();
		if (!pathBounds) throw new Error("Missing narrow filter path pane");
		expect(pathBounds.x + pathBounds.width).toBe(320);
		await page.locator(".gx-explorer-view-results").click();
		await page.waitForFunction(() => {
			const bounds = document.querySelector(".gx-table-wrap")?.getBoundingClientRect();
			return bounds && bounds.left >= 0 && bounds.right <= innerWidth;
		});
		expect(await page.locator(".gx-table tbody tr").first().evaluate((row) => row === document.activeElement)).toBe(true);
		await explorer.evaluate((pane) => pane.scrollTo({ left: 0 }));
		expect((await page.getByRole("complementary", { name: "Object types and filters" }).boundingBox())?.x).toBe(0);
		await page.setViewportSize({ width: 720, height: 653 });
		await page.getByRole("tab", { name: "Charts", exact: true }).click();
		await page.locator(".gx-chart-card").first().waitFor();
		const chartOverflow = await page.locator(".gx-charts").evaluate((pane) => pane.scrollWidth - pane.clientWidth);
		expect(chartOverflow).toBe(0);
		const footer = page.locator(".gx-explorer-results-foot");
		const viewResults = footer.getByRole("button", { name: /View results \(\d+\)/ });
		expect(await viewResults.textContent()).toMatch(/\([1-9]\d*\)/);
		await viewResults.focus();
		await page.keyboard.press("Enter");
		expect(await page.getByRole("tab", { name: "Results", exact: true }).getAttribute("aria-selected")).toBe("true");
		await page.waitForFunction(() => document.activeElement?.matches(".gx-table tbody tr"));
		const rowCount = await page.locator(".gx-table tbody tr").count();
		expect(await viewResults.textContent()).toBe(`View results (${rowCount.toLocaleString()})`);
		await page.setViewportSize({ width: 720, height: 420 });
		const table = page.locator(".gx-table-wrap");
		await table.evaluate((pane) => {
			pane.style.maxHeight = "40px";
			pane.scrollTo({ top: pane.scrollHeight, left: pane.scrollWidth });
		});
		expect(await table.evaluate((pane) => pane.scrollTop)).toBeGreaterThan(0);
		expect(await table.evaluate((pane) => pane.scrollLeft)).toBeGreaterThan(0);
		await viewResults.click();
		await page.waitForFunction(() => document.querySelector(".gx-table-wrap")?.scrollTop === 0);
		expect(await table.evaluate((pane) => pane.scrollLeft)).toBe(0);
		await table.evaluate((pane) => pane.style.removeProperty("max-height"));
		await page.setViewportSize({ width: 720, height: 420 });
		for (let i = 0; i < 4; i++) {
			await page.getByRole("textbox", { name: "Search properties" }).fill(`step-${i}`);
			await page.keyboard.press("Enter");
		}
		await page.locator(".gx-xp-step").last().locator(".gx-xp-count").waitFor();
		expect(await page.locator(".gx-xp").evaluate((pane) => pane.scrollHeight > pane.clientHeight)).toBe(true);
		const pinned = await footer.boundingBox();
		if (!pinned) throw new Error("Missing pinned Results footer");
		expect(pinned.y + pinned.height).toBeLessThanOrEqual(420);
		await page.locator(".gx-xp").evaluate((pane) => pane.scrollTo({ top: 0 }));
		const lastRemove = page.getByRole("button", { name: "Remove step 4", exact: true });
		await lastRemove.focus();
		const focusedRemove = await lastRemove.boundingBox();
		const focusedFooter = await footer.boundingBox();
		if (!focusedRemove || !focusedFooter) throw new Error("Missing focused filter control");
		expect(focusedRemove.y + focusedRemove.height).toBeLessThanOrEqual(focusedFooter.y);
		await page.locator(".gx-xp").evaluate((pane) => pane.scrollTo({ top: pane.scrollHeight }));
		const lastPathContent = await page.locator(".gx-xp-links").boundingBox();
		const scrolledFooter = await footer.boundingBox();
		if (!lastPathContent || !scrolledFooter) throw new Error("Missing scrollable path content");
		expect(lastPathContent.y + lastPathContent.height).toBeLessThanOrEqual(scrolledFooter.y + 1);
		await page.getByRole("button", { name: "View results (0)", exact: true }).focus();
		await page.keyboard.press(" ");
		expect(await page.getByText("No matching objects", { exact: true }).isVisible()).toBe(true);
		expect(await page.getByRole("tab", { name: "Results", exact: true }).getAttribute("aria-selected")).toBe("true");
		await page.setViewportSize({ width: 320, height: 420 });
		await explorer.evaluate((pane) => pane.scrollTo({ left: pane.scrollWidth }));
		await page.getByRole("button", { name: "View results (0)", exact: true }).click();
		await page.waitForFunction(() => {
			const bounds = document.querySelector(".gx-results")?.getBoundingClientRect();
			return bounds && bounds.left >= 0 && bounds.right <= innerWidth;
		});
		expect(await page.locator(".gx-results").evaluate((pane) => pane === document.activeElement)).toBe(true);
		await page.setViewportSize({ width: 720, height: 420 });
		await page.getByRole("button", { name: "Clear all", exact: true }).click();
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.setViewportSize({ width: 720, height: 653 });
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		expect(await page.getByRole("checkbox", { name: "Select all", exact: true }).isChecked()).toBe(true);
		const toolbar = page.locator(".gx-explorer .gx-toolbar");
		const bounds = await toolbar.boundingBox();
		if (!bounds) throw new Error("Missing exploration toolbar");
		for (const name of ["Add to graph", "Add to map"]) {
			const button = page.getByRole("button", { name, exact: true });
			await button.scrollIntoViewIfNeeded();
			const box = await button.boundingBox();
			if (!box) throw new Error(`Missing toolbar button ${name}`);
			expect(box.y).toBeGreaterThanOrEqual(bounds.y);
			expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height);
			expect(box.x).toBeGreaterThanOrEqual(bounds.x);
			expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
		}
		const save = page.getByRole("button", { name: "Save as", exact: true });
		await save.scrollIntoViewIfNeeded();
		const saveBounds = await save.boundingBox();
		if (!saveBounds) throw new Error("Missing Save as button");
		expect(saveBounds.y).toBeGreaterThanOrEqual(bounds.y);
		expect(saveBounds.y + saveBounds.height).toBeLessThanOrEqual(bounds.y + bounds.height);
		await save.click();
		await page.getByRole("textbox", { name: "Exploration name" }).fill("Frame check");
		expect(await page.getByRole("button", { name: "Save exploration", exact: true }).isEnabled()).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Add to map", exact: true }).click();
		expect(new URL(page.url()).pathname).toBe("/workspace/gaiaHomeApp");
		expect(errors).toEqual([]);
	} finally {
		await page.close();
	}
}, 240_000);
