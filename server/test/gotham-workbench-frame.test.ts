import { afterAll, beforeAll, expect, test } from "bun:test";
import { login } from "./auth-server";

const origin = process.env.FOSSANTIR_WORKBENCH_TEST_ORIGIN;
const browserTest = test.skipIf(!origin);
let browser: Awaited<ReturnType<typeof import("playwright").chromium.launch>>;
let page: import("playwright").Page;

beforeAll(async () => {
	if (!origin) return;
	const { chromium } = await import("playwright");
	const { cookie } = await login(origin, "admin", process.env.FOSSANTIR_ADMIN_PASSWORD ?? "frame-pass");
	browser = await chromium.launch({ headless: true });
	page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
	await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice(cookie.indexOf("=") + 1), url: origin }]);
	await page.goto(`${origin}/workspace/targetWorkbench`);
	await page.locator(".gx-wb-col").first().waitFor();
}, 240_000);

afterAll(async () => {
	await browser?.close();
});

browserTest("keeps the native board frame and detail pane inside the viewport", async () => {
	const geometry = await page.evaluate(() => {
		const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON();
		return { bar: rect(".gx-bar"), toolbar: rect(".gx-wb-toolbar"), toolbarBackground: getComputedStyle(document.querySelector(".gx-wb-toolbar")!).backgroundColor, columns: rect(".gx-wb-columns"), column: rect(".gx-wb-col"), columnHeader: rect(".gx-wb-col-head"), divider: getComputedStyle(document.querySelector(".gx-wb-col-head")!).borderBottomColor, columnBackground: getComputedStyle(document.querySelector(".gx-wb-col")!).backgroundColor, gutterBackground: getComputedStyle(document.querySelector(".gx-wb-columns")!).backgroundColor };
	});
	expect(geometry.bar.height).toBe(32);
	expect(geometry.toolbar.y).toBe(32);
	expect(geometry.toolbar.height).toBe(38);
	expect(geometry.toolbarBackground).toBe("rgb(17, 20, 24)");
	expect(geometry.columns.y).toBe(70);
	expect(geometry.column.width).toBe(296);
	const frame = await page.locator(".gx-wb-columns").evaluate((element) => {
		const column = element.querySelector(".gx-wb-col");
		if (!column) throw new Error("Missing stage column");
		const result = { gap: getComputedStyle(element).columnGap, border: getComputedStyle(column).borderLeftColor, shadow: getComputedStyle(column).boxShadow };
		column.classList.add("gx-drop");
		const dropShadow = getComputedStyle(column).boxShadow;
		column.classList.remove("gx-drop");
		return { ...result, dropShadow };
	});
	expect(frame.gap).toBe("4px");
	expect(frame.border).toBe("rgb(47, 52, 60)");
	expect(frame.shadow).toBe("none");
	expect(frame.dropShadow).toContain("rgb(76, 144, 240)");
	expect(geometry.columnHeader.height).toBe(43);
	expect(geometry.divider).toBe("rgb(47, 52, 60)");
	expect(geometry.columnBackground).toBe("rgb(28, 33, 39)");
	expect(geometry.gutterBackground).toBe("rgb(17, 20, 24)");
	await page.locator(".gx-wb-card").first().click();
	const panel = await page.locator(".gx-wb-panel").boundingBox();
	expect(panel?.width).toBe(466);
	expect(panel?.x).toBe(1454);
	expect(panel?.y).toBe(70);
	expect(panel && panel.x + panel.width).toBe(1920);
	expect(await page.locator(".gx-wb-panel").evaluate((element) => getComputedStyle(element).borderLeftColor)).toBe("rgb(64, 72, 84)");
	expect(await page.locator(".gx-wb-panel").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(37, 42, 49)");
});

browserTest("lets narrow viewport users reach the rightmost board tools without clipping the frame", async () => {
	await page.setViewportSize({ width: 800, height: 704 });
	const before = await page.locator(".gx-wb-toolbar").evaluate((element) => ({ width: element.clientWidth, contentWidth: element.scrollWidth, scrollLeft: element.scrollLeft }));
	expect(before.width).toBe(800);
	expect(before.contentWidth).toBeGreaterThan(before.width);
	await page.locator(".gx-wb-toolbar").evaluate((element) => { element.scrollLeft = element.scrollWidth; });
	const after = await page.locator(".gx-wb-toolbar").evaluate((element) => ({ scrollLeft: element.scrollLeft, contentWidth: element.scrollWidth, width: element.clientWidth }));
	expect(after.scrollLeft).toBe(after.contentWidth - after.width);
	const map = await page.getByRole("button", { name: "Map", exact: true }).boundingBox();
	expect(map!.x).toBeGreaterThanOrEqual(0);
	expect(map!.x + map!.width).toBeLessThanOrEqual(800);
	const columns = await page.locator(".gx-wb-columns").boundingBox();
	expect(columns?.width).toBe(334);
});

browserTest("keeps selected details and their close action visible at a 320px viewport", async () => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.locator(".gx-wb-card").first().click();
	const panel = await page.locator(".gx-wb-panel").boundingBox();
	expect(panel?.x).toBe(4);
	expect(panel?.width).toBe(316);
	const close = await page.getByRole("button", { name: "Close details" }).boundingBox();
	expect(close!.x).toBeGreaterThanOrEqual(0);
	expect(close!.x + close!.width).toBeLessThanOrEqual(320);
	await page.getByRole("button", { name: "Close details" }).click();
	expect(await page.locator(".gx-wb-panel").count()).toBe(0);
});

browserTest("keeps the selected details reachable when no cards match at compact widths", async () => {
	await page.locator(".gx-wb-card").first().click();
	await page.getByRole("textbox", { name: "Search cards" }).fill("no-civilian-case-matches-this-query");
	await page.getByText("No matching cards", { exact: true }).waitFor();
	const close = page.getByRole("button", { name: "Close details" });
	for (const width of [480, 320]) {
		await page.setViewportSize({ width, height: 640 });
		const panel = await page.locator(".gx-wb-panel").boundingBox();
		expect(panel && panel.x + panel.width).toBe(width);
		const button = await close.boundingBox();
		expect(button && button.x + button.width).toBeLessThanOrEqual(width);
	}
	await close.click();
	expect(await page.locator(".gx-wb-panel").count()).toBe(0);
	await page.getByRole("button", { name: "Clear filters" }).click();
	await page.locator(".gx-wb-card").first().waitFor();
});

browserTest("keeps Add card inside the compact viewport without narrowing it on desktop", async () => {
	const trigger = page.getByRole("button", { name: "Add card", exact: true });
	const picker = page.locator(".bp6-popover:has(.gx-wb-add)");
	const input = picker.getByPlaceholder("Search objects to add");
	for (const width of [1504, 320, 240]) {
		await page.setViewportSize({ width, height: 200 });
		await trigger.click();
		await input.waitFor();
		const bounds = await picker.boundingBox();
		const field = await input.boundingBox();
		if (!bounds || !field) throw new Error("Add card picker must be visible");
		expect(bounds.width).toBe(Math.min(320, width - 8));
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
		expect(field.x + field.width).toBeLessThanOrEqual(bounds.x + bounds.width);
		await input.press("Escape");
		await picker.waitFor({ state: "hidden" });
	}
});

browserTest("keeps Workbench popovers inside a short viewport", async () => {
	await page.setViewportSize({ width: 320, height: 200 });
	await page.locator(".gx-wb-card").first().click();
	for (const trigger of [
		page.locator(".gx-wb-toolbar .gx-wb-drop").nth(0),
		page.locator(".gx-wb-toolbar .gx-wb-drop").nth(1),
		page.locator(".gx-wb-toolbar .gx-bordered").first(),
		page.getByRole("button", { name: "Move card", exact: true }),
		page.getByRole("button", { name: "More actions", exact: true }),
		page.locator(".gx-wb-pick"),
		page.locator(".gx-wb-moveto-btn"),
	]) {
		await trigger.click();
		const popover = page.locator(".bp6-popover:has(.bp6-menu)");
		await popover.waitFor();
		await page.waitForFunction(() => {
			const node = document.querySelector(".bp6-popover:has(.bp6-menu)");
			if (!node) return false;
			const box = node.getBoundingClientRect();
			return box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
		}, undefined, { timeout: 2500 });
		await popover.getByRole("menuitem").first().focus();
		await page.keyboard.press("Escape");
		await popover.waitFor({ state: "hidden" });
	}
});
