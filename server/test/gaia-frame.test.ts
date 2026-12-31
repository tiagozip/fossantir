import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const playwrightPath = process.env.PLAYWRIGHT_PATH ?? "playwright";

test("Gaia selection overlay preserves measured 1080p geometry and map access", async () => {
	const { chromium } = await import(playwrightPath);
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		const css = await Bun.file(join(root, "web/gotham/gotham.css")).text();
		const frame = await Bun.file(join(root, "web/gotham/gaia-frame.css")).text();
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><style>* { box-sizing: border-box } body { margin: 0 } .fixture { height: calc(100dvh - 32px) }</style><style>${css}\n${frame}</style><header class="gx-bar"></header><main class="fixture"><div class="gx-gaia"><div class="gx-gaia-body"><aside class="gx-left"><div class="gx-tabs"><div class="bp6-tab-list" style="display:flex"><div class="bp6-tab-indicator"></div><button class="bp6-tab">Map layers</button><button class="bp6-tab">Data sources</button><button class="bp6-tab">Tools</button></div></div><label class="gx-left-search"><input aria-label="Search this map" /></label><div class="gx-tree">Layers</div></aside><section class="gx-map-area"><div class="gx-map"><div class="gx-float-col"><span class="bp6-popover-target"><button class="gx-float-btn">Basemap</button></span><span class="bp6-popover-target"><button class="gx-float-btn">Drawing tools</button></span></div><nav class="gx-rail"><button class="gx-rail-btn gx-active">Selection panel</button><button class="gx-rail-btn">Object list</button><button class="gx-rail-btn">Comments</button></nav><button class="gx-collapse">Collapse</button><div class="gx-tool-col">${Array.from({ length: 7 }, () => '<button class="gx-tool">Tool</button>').join("")}</div><div class="gx-map-controls">${Array.from({ length: 3 }, () => '<div class="gx-control-group"><span class="gx-control-dot"></span><button class="gx-tool">Control</button><button class="gx-tool">Control</button></div>').join("")}</div></div></section><aside class="gx-sel"><header class="gx-sel-head">Selection<button class="close-selection">Close selection</button></header><div class="gx-sel-scroll">Object properties</div></aside></div><footer class="gx-status"></footer></div></main></body></html>`);
		expect(await page.locator(".gx-bar").boundingBox()).toMatchObject({ x: 0, y: 0, width: 1920, height: 32 });
		expect(await page.locator(".gx-bar").evaluate((element: HTMLElement) => getComputedStyle(element).borderBottomColor)).toBe("rgb(17, 20, 24)");
		expect(await page.locator(".gx-map-area").evaluate((element: HTMLElement) => { const rule = getComputedStyle(element, "::before"); return { top: rule.top, height: rule.height, bg: rule.backgroundColor, events: rule.pointerEvents }; })).toEqual({ top: "0px", height: "1px", bg: "rgb(52, 61, 75)", events: "none" });
		expect(await page.locator(".gx-left").boundingBox()).toMatchObject({ x: 0, y: 32, width: 328 });
		expect(await page.locator(".gx-left-search").boundingBox()).toMatchObject({ x: 6, y: 84, width: 315, height: 30 });
		expect(await page.locator(".gx-tree").boundingBox()).toMatchObject({ y: 120 });
		expect(await page.locator(".gx-tabs .bp6-tab").first().evaluate((element: HTMLElement) => getComputedStyle(element).paddingTop)).toBe("2px");
		expect(await page.locator(".gx-tabs .bp6-tab-indicator").evaluate((element: HTMLElement) => ({ height: getComputedStyle(element).height, margin: getComputedStyle(element).marginBottom }))).toEqual({ height: "4px", margin: "-2px" });
		await page.getByRole("textbox", { name: "Search this map" }).click({ trial: true, timeout: 5000 });
		expect(await page.locator(".gx-sel").boundingBox()).toMatchObject({ x: 1632, y: 32, width: 288, height: 748 });
		expect(await page.locator(".gx-sel").evaluate((element: HTMLElement) => getComputedStyle(element).backgroundColor)).toBe("rgb(28, 33, 39)");
		expect(await page.locator(".gx-sel-head").boundingBox()).toMatchObject({ y: 32, height: 34 });
		expect(await page.locator(".gx-sel-head").evaluate((element: HTMLElement) => getComputedStyle(element).paddingTop)).toBe("6px");
		expect(await page.locator(".gx-sel").evaluate((element: HTMLElement) => ({ left: getComputedStyle(element).borderLeftColor, bottom: getComputedStyle(element).borderBottomColor }))).toEqual({ left: "rgb(28, 33, 39)", bottom: "rgb(28, 33, 39)" });
		expect(await page.locator(".gx-tabs").evaluate((element: HTMLElement) => ({ bg: getComputedStyle(element).backgroundColor, shadow: getComputedStyle(element).boxShadow }))).toEqual({ bg: "rgb(28, 33, 39)", shadow: "rgb(53, 59, 61) 0px 1px 0px 0px inset" });
		expect(await page.locator(".gx-sel-head").evaluate((element: HTMLElement) => getComputedStyle(element).backgroundColor)).toBe("rgb(28, 33, 39)");
		expect(await page.locator(".gx-sel-head").evaluate((element: HTMLElement) => getComputedStyle(element).boxShadow)).toBe("rgb(53, 59, 61) 0px 1px 0px 0px inset, rgb(48, 54, 56) 0px -1px 0px 0px inset");
		expect(await page.locator(".gx-left").evaluate((element: HTMLElement) => getComputedStyle(element).backgroundColor)).toBe("rgb(37, 42, 49)");
		expect(await page.locator(".gx-map-area").boundingBox()).toMatchObject({ x: 328, width: 1592 });
		expect(await page.locator(".gx-rail").boundingBox()).toMatchObject({ x: 1598, y: 38, width: 32, height: 92 });
		expect(await page.locator(".gx-rail").evaluate((element: HTMLElement) => ({ bg: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderTopColor }))).toEqual({ bg: "rgb(37, 42, 49)", border: "rgb(52, 62, 69)" });
		expect(await page.locator(".gx-rail-btn.gx-active").evaluate((element: HTMLElement) => getComputedStyle(element).backgroundColor)).toBe("rgb(22, 30, 35)");
		await page.getByRole("button", { name: "Selection panel", exact: true }).click({ trial: true, timeout: 5000 });
		await page.getByRole("button", { name: "Comments", exact: true }).click({ trial: true, timeout: 5000 });
		expect(await page.locator(".gx-map-controls").boundingBox()).toMatchObject({ x: 1882, y: 902, width: 32, height: 150 });
		expect(await page.locator(".gx-map-controls .gx-control-group").first().evaluate((element: HTMLElement) => getComputedStyle(element).borderTopColor)).toBe("rgb(52, 62, 69)");
		expect(await page.locator(".gx-float-btn").first().boundingBox()).toMatchObject({ x: 332, y: 38, width: 49, height: 28 });
		expect(await page.locator(".gx-float-btn").first().evaluate((element: HTMLElement) => ({ gap: getComputedStyle(element).columnGap, padding: getComputedStyle(element).padding }))).toEqual({ gap: "0px", padding: "0px 10px 0px 8px" });
		expect(await page.locator(".gx-float-btn").first().evaluate((element: HTMLElement) => ({ bg: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderTopColor }))).toEqual({ bg: "rgb(35, 44, 51)", border: "rgb(52, 62, 69)" });
		const drawingColumn = page.locator(".gx-tool-col");
		expect(await drawingColumn.boundingBox()).toMatchObject({ x: 332, y: 838, width: 32, height: 212 });
		expect(await drawingColumn.evaluate((element: HTMLElement) => ({ bg: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderTopColor }))).toEqual({ bg: "rgb(37, 42, 49)", border: "rgb(52, 62, 69)" });
		const lastDrawing = drawingColumn.getByRole("button").last();
		expect(await lastDrawing.evaluate((element: HTMLElement) => {
			const bounds = element.getBoundingClientRect();
			return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.bottom - 2));
		})).toBe(true);
		await lastDrawing.click({ trial: true, timeout: 5000 });
		await page.getByRole("button", { name: "Basemap" }).click({ trial: true, timeout: 5000 });
		await page.setViewportSize({ width: 1280, height: 480 });
		const panel = await page.locator(".gx-sel").boundingBox();
		const controls = await page.locator(".gx-map-controls").boundingBox();
		expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThan(controls?.y ?? 0);
		await page.getByRole("button", { name: "Control", exact: true }).first().click({ trial: true, timeout: 5000 });
		const drawing = page.locator(".gx-tool-col .gx-tool");
		for (const width of [1280, 760, 641]) {
			await page.setViewportSize({ width, height: 240 });
			const compact = await page.locator(".gx-sel").boundingBox();
			expect(compact?.height).toBeGreaterThanOrEqual(100);
			expect((await drawing.first().boundingBox())?.y).toBeGreaterThanOrEqual(32);
			await drawing.first().click({ trial: true, timeout: 5000 });
			await drawing.last().click({ trial: true, timeout: 5000 });
			await page.getByRole("button", { name: "Control", exact: true }).last().click({ trial: true, timeout: 5000 });
			const handle = page.getByRole("button", { name: "Collapse" });
			const handleBounds = await handle.boundingBox();
			const rowBounds = await drawingColumn.boundingBox();
			expect(handleBounds?.x).toBeGreaterThanOrEqual((rowBounds?.x ?? 0) + (rowBounds?.width ?? 0));
			await handle.click({ trial: true, timeout: 5000 });
		}
		await page.setViewportSize({ width: 1920, height: 1080 });
		await page.setViewportSize({ width: 320, height: 240 });
		const shortPanel = await page.locator(".gx-sel").boundingBox();
		expect(shortPanel?.height).toBeGreaterThanOrEqual(100);
		const shortDrawing = await drawingColumn.boundingBox();
		expect((shortPanel?.y ?? 0) + (shortPanel?.height ?? 0)).toBeLessThanOrEqual(shortDrawing?.y ?? 0);
		expect(shortDrawing?.y).toBeGreaterThanOrEqual(32);
		expect((shortDrawing?.x ?? 0) + (shortDrawing?.width ?? 0)).toBeLessThanOrEqual(320);
		const shortHandle = page.getByRole("button", { name: "Collapse" });
		expect((await shortHandle.boundingBox())?.x).toBeGreaterThanOrEqual((shortDrawing?.x ?? 0) + (shortDrawing?.width ?? 0));
		await shortHandle.click({ trial: true, timeout: 5000 });
		await page.setViewportSize({ width: 320, height: 480 });
		expect(await page.locator(".gx-tabs").evaluate((element: HTMLElement) => element.scrollWidth <= element.clientWidth)).toBe(true);
		expect(await page.locator(".gx-map-area").boundingBox()).toMatchObject({ x: 0, width: 320 });
		expect((await page.locator(".gx-left").boundingBox())?.width).toBeLessThanOrEqual(272);
		await page.getByRole("button", { name: "Collapse" }).click({ trial: true, timeout: 5000 });
		await page.getByRole("button", { name: "Close selection" }).click({ trial: true, timeout: 5000 });
		await page.locator(".gx-left").evaluate((element: HTMLElement) => { element.style.display = "none"; });
		await page.getByRole("button", { name: "Control", exact: true }).last().click({ trial: true, timeout: 5000 });
		await page.locator(".gx-left").evaluate((element: HTMLElement) => element.style.removeProperty("display"));
		await page.setViewportSize({ width: 1920, height: 1080 });
		await page.locator(".gx-sel").evaluate((element: HTMLElement) => element.remove());
		await page.setViewportSize({ width: 320, height: 480 });
		await page.getByRole("button", { name: "Tools", exact: true }).click({ trial: true, timeout: 5000 });
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect(await page.locator(".gx-map-area").boundingBox()).toMatchObject({ x: 328, width: 1592 });
		expect(await page.locator(".gx-rail").boundingBox()).toMatchObject({ x: 1886, y: 38, width: 32, height: 92 });
		const collapse = page.getByRole("button", { name: "Collapse" });
		expect(await collapse.boundingBox()).toMatchObject({ x: 328, y: 222 });
		for (const height of [480, 460]) {
			await page.setViewportSize({ width: 1280, height });
			const bounds = await collapse.boundingBox();
			const toolbar = await page.locator(".gx-tool-col").boundingBox();
			expect(bounds?.x).toBeGreaterThanOrEqual((toolbar?.x ?? 0) + (toolbar?.width ?? 0));
			await collapse.click({ trial: true, timeout: 5000 });
		}
		for (const width of [640, 480, 320]) {
			await page.setViewportSize({ width, height: 480 });
			const bounds = await collapse.boundingBox();
			const toolbar = await drawingColumn.boundingBox();
			const mapControls = await page.locator(".gx-map-controls").boundingBox();
			expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(toolbar?.x ?? 0);
			expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(mapControls?.x ?? 0);
			await collapse.click({ trial: true, timeout: 5000 });
		}
	} finally {
		await browser.close();
	}
});
