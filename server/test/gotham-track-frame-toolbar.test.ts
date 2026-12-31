import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");
let output: string | undefined;

beforeAll(async () => {
	output = await mkdtemp(resolve(tmpdir(), "gotham-track-frame-toolbar-"));
	const html = resolve(output, "index.html");
	const build = await Bun.build({ entrypoints: [resolve(import.meta.dir, "fixtures/gotham-track-frame.tsx")], outdir: output, target: "browser", format: "iife" });
	expect(build.success).toBe(true);
	const faces = ([
		[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
		[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
		[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
	] as const).flatMap(([weight, sha]) => {
		const font = resolve(root, `bundles/frontend/${sha}.woff2`);
		return existsSync(font) ? [`@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};src:url(${font}) format("woff2")}`] : [];
	}).join("");
	await Bun.write(html, `<html class="bp6-dark"><head><link rel="stylesheet" href="${resolve(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")}"><link rel="stylesheet" href="${resolve(root, "web/gotham/gotham.css")}"><style>${faces}html,body,#root{margin:0;width:100%;height:100%}.gx-gaia-body{height:100%}.gx-map-area{background:#282d34}</style></head><body class="bp6-dark"><div id="root"></div><script src="./gotham-track-frame.js"></script></body></html>`);
});

afterAll(async () => {
	if (!output) return;
	await rm(output, { recursive: true, force: true });
});

test("track frame supports keyboard search, toolbar, collapse and narrow layout", async () => {
	if (!output) throw new Error("Track frame fixture was not built");
	const html = resolve(output, "index.html");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1203, height: 616 } });
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		page.on("pageerror", (error) => errors.push(error.message));
		await page.goto(`file://${html}`);
		await page.evaluate(() => document.fonts.ready);
		if (existsSync(resolve(root, "bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2"))) {
			expect(await page.evaluate(() => document.fonts.check('14px "source-sans-pro"'))).toBe(true);
		}
		const search = page.getByPlaceholder("Search tracks");
		await search.focus();
		await page.keyboard.type("delivery");
		expect(await search.inputValue()).toBe("delivery");
		expect(await page.getByLabel("Current search").textContent()).toBe("delivery");
		expect(await search.evaluate((node) => getComputedStyle(node).boxShadow)).not.toBe("none");
		const mine = page.getByLabel("My objects");
		const idleToolbar = await Promise.all([search, mine, page.getByRole("region", { name: "Track list" }), page.getByLabel("Map", { exact: true })].map((node) => node.boundingBox()));
		await mine.focus();
		await page.keyboard.press("Enter");
		expect(await mine.getAttribute("aria-pressed")).toBe("true");
		expect(await Promise.all([search, mine, page.getByRole("region", { name: "Track list" }), page.getByLabel("Map", { exact: true })].map((node) => node.boundingBox()))).toEqual(idleToolbar);
		const mapOpen = await page.getByLabel("Map", { exact: true }).boundingBox();
		const openPanelWidth = await page.getByRole("complementary", { name: "Live tracks", exact: true }).evaluate((node) => node.getBoundingClientRect().width);
		await page.getByLabel("Close live tracks").focus();
		await page.keyboard.press("Enter");
		expect(await page.getByLabel("Toggle live tracks").getAttribute("aria-expanded")).toBe("false");
		const collapsedMap = await page.getByLabel("Map", { exact: true }).boundingBox();
		expect(collapsedMap?.x).toBe((mapOpen?.x ?? 0) - openPanelWidth);
		expect(collapsedMap?.width).toBe((mapOpen?.width ?? 0) + openPanelWidth);
		expect(await page.getByRole("complementary", { name: "Live tracks", exact: true }).count()).toBe(0);
		expect(await page.getByLabel("Toggle live tracks").evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Enter");
		const frame = page.getByRole("complementary", { name: "Live tracks", exact: true });
		expect(await frame.count()).toBe(1);
		expect(await page.getByLabel("Map", { exact: true }).boundingBox()).toEqual(mapOpen);
		const listRegion = page.getByRole("region", { name: "Track list" });
		const noticeRegion = page.getByRole("region", { name: "Track notice" });
		const withNotice = await listRegion.boundingBox();
		const noticeHeight = await noticeRegion.evaluate((node) => node.getBoundingClientRect().height);
		const searchBefore = await search.boundingBox();
		const mapBefore = await page.getByLabel("Map", { exact: true }).boundingBox();
		await page.getByLabel("Toggle notice").evaluate((node) => node.click());
		expect(await noticeRegion.count()).toBe(0);
		const withoutNotice = await listRegion.boundingBox();
		expect(withoutNotice?.height).toBe((withNotice?.height ?? 0) + noticeHeight);
		expect(await search.boundingBox()).toEqual(searchBefore);
		expect(await page.getByLabel("Map", { exact: true }).boundingBox()).toEqual(mapBefore);
		await page.getByLabel("Toggle notice").evaluate((node) => node.click());
		expect(await listRegion.boundingBox()).toEqual(withNotice);
		await page.getByLabel("Toggle long list").evaluate((node) => node.click());
		const beforeScrollBoxes = await Promise.all([frame.locator(".gx-track-panel-head"), frame.locator(".gx-track-panel-tools"), noticeRegion, page.getByLabel("Map", { exact: true })].map((node) => node.boundingBox()));
		const longMetrics = await listRegion.evaluate((node) => ({ clientHeight: node.clientHeight, scrollHeight: node.scrollHeight, clientWidth: node.clientWidth, scrollWidth: node.scrollWidth }));
		expect(longMetrics.scrollHeight).toBeGreaterThan(longMetrics.clientHeight);
		expect(longMetrics.scrollWidth).toBeLessThanOrEqual(longMetrics.clientWidth);
		await listRegion.hover();
		await page.mouse.wheel(0, 600);
		await page.waitForFunction(() => (document.querySelector(".gx-track-panel-scroll")?.scrollTop ?? 0) > 0);
		expect(await frame.evaluate((node) => node.scrollTop)).toBe(0);
		expect(await Promise.all([frame.locator(".gx-track-panel-head"), frame.locator(".gx-track-panel-tools"), noticeRegion, page.getByLabel("Map", { exact: true })].map((node) => node.boundingBox()))).toEqual(beforeScrollBoxes);
		await page.getByLabel("Toggle long list").evaluate((node) => node.click());
		await page.setViewportSize({ width: 360, height: 616 });
		const narrow = await frame.evaluate((node) => ({ width: node.getBoundingClientRect().width, scrollWidth: node.scrollWidth }));
		expect(narrow.width).toBeLessThanOrEqual(240);
		expect(narrow.scrollWidth).toBeLessThanOrEqual(240);
		const longName = "DeliveryVan".repeat(100);
		await page.getByPlaceholder("Search tracks").fill(longName);
		const notice = page.getByLabel("Track notice");
		expect(await notice.textContent()).toBe(`Task assigned for ${longName}.`);
		const widths = await frame.evaluate((node) => ({ width: node.clientWidth, scrollWidth: node.scrollWidth }));
		expect(widths.scrollWidth).toBeLessThanOrEqual(widths.width);
		const list = page.getByRole("region", { name: "Track list" });
		expect(await list.count()).toBe(1);
		const listWidths = await list.evaluate((node) => ({ clientWidth: node.clientWidth, scrollWidth: node.scrollWidth }));
		expect(listWidths.scrollWidth).toBeLessThanOrEqual(listWidths.clientWidth);
		const footer = page.getByRole("region", { name: "Track notice" });
		const dimensions = await footer.evaluate((node) => ({ bottom: node.getBoundingClientRect().bottom, height: node.getBoundingClientRect().height, scrollHeight: node.scrollHeight }));
		expect(dimensions.bottom).toBeLessThanOrEqual(616);
		expect(dimensions.height).toBeLessThanOrEqual(96);
		expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.height);
		await mine.focus();
		await page.keyboard.press("Tab");
		expect(await page.getByRole("region", { name: "Track list" }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await footer.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		await page.waitForFunction(() => (document.querySelector(".gx-track-panel-footer")?.scrollTop ?? 0) > 0);
		expect(await notice.textContent()).toBe(`Task assigned for ${longName}.`);
		await page.setViewportSize({ width: 240, height: 616 });
		const smallCount = frame.locator(".gx-track-panel-count");
		expect(await smallCount.innerText()).toBe("2");
		expect(await smallCount.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
		await search.fill("delivery");
		const searchBounds = await search.evaluate((node) => {
			const input = node.getBoundingClientRect();
			const wrapper = node.parentElement?.getBoundingClientRect();
			return { inputLeft: input.left, inputRight: input.right, inputTop: input.top, inputBottom: input.bottom, wrapperLeft: wrapper?.left, wrapperRight: wrapper?.right, textWidth: input.width - Number.parseFloat(getComputedStyle(node).paddingLeft) - Number.parseFloat(getComputedStyle(node).paddingRight) };
		});
		expect(searchBounds.textWidth).toBeGreaterThan(0);
		expect(searchBounds.inputLeft).toBeGreaterThanOrEqual(searchBounds.wrapperLeft ?? Number.POSITIVE_INFINITY);
		expect(searchBounds.inputRight).toBeLessThanOrEqual(searchBounds.wrapperRight ?? Number.NEGATIVE_INFINITY);
		const mineBounds = await mine.boundingBox();
		const inputOverlapsMine = searchBounds.inputRight > (mineBounds?.x ?? Number.POSITIVE_INFINITY) && searchBounds.inputLeft < ((mineBounds?.x ?? 0) + (mineBounds?.width ?? 0)) && searchBounds.inputBottom > (mineBounds?.y ?? Number.POSITIVE_INFINITY) && searchBounds.inputTop < ((mineBounds?.y ?? 0) + (mineBounds?.height ?? 0));
		expect(inputOverlapsMine).toBe(false);
		await page.getByLabel("Close live tracks").focus();
		await page.keyboard.press("Tab");
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await mine.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(searchBounds.inputBottom).toBeLessThanOrEqual(mineBounds?.y ?? Number.NEGATIVE_INFINITY);
		await search.fill(longName);
		await page.getByLabel("Use large count").evaluate((node) => node.click());
		await page.setViewportSize({ width: 320, height: 160 });
		const header = frame.locator(".gx-track-panel-head");
		const count = frame.locator(".gx-track-panel-count");
		const close = page.getByRole("button", { name: "Close live tracks" });
		const headerWidths = await header.evaluate((node) => ({ clientWidth: node.clientWidth, scrollWidth: node.scrollWidth }));
		expect(headerWidths.scrollWidth).toBeLessThanOrEqual(headerWidths.clientWidth);
		const countRight = await count.evaluate((node) => node.getBoundingClientRect().right);
		const closeLeft = await close.evaluate((node) => node.getBoundingClientRect().left);
		expect(countRight).toBeLessThanOrEqual(closeLeft);
		await header.hover();
		await page.mouse.wheel(500, 0);
		expect(await frame.evaluate((node) => node.scrollLeft)).toBe(0);
		await close.click();
		expect(await page.getByLabel("Toggle live tracks").evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		const frameBottom = await frame.evaluate((node) => node.getBoundingClientRect().bottom);
		expect(await footer.evaluate((node) => node.getBoundingClientRect().bottom)).toBeLessThanOrEqual(frameBottom);
		expect(await footer.evaluate((node) => node.scrollHeight)).toBeGreaterThan(64);
		await page.setViewportSize({ width: 320, height: 100 });
		await page.getByPlaceholder("Search tracks").fill("");
		expect(await notice.textContent()).toBe("2 moving objects");
		await page.getByLabel("Toggle live tracks").focus();
		await page.keyboard.press("Tab");
		expect(await page.getByRole("button", { name: "Close live tracks" }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		await page.waitForFunction(() => {
			const panel = document.querySelector(".gx-track-panel");
			return panel && panel.scrollTop + panel.clientHeight >= panel.scrollHeight;
		});
		const tiny = await footer.evaluate((node) => ({ bottom: node.getBoundingClientRect().bottom, textBottom: node.querySelector("output")?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY }));
		expect(tiny.bottom).toBeLessThanOrEqual(100);
		expect(tiny.textBottom).toBeLessThanOrEqual(100);
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
});
