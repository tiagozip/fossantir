import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { loadGraphDetailFonts } from "./graph-detail-fonts";

const root = new URL("../../", import.meta.url);

test("places the zoom and fit stack below the helper buttons without reserving a canvas gutter", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing app bundle");
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8904/**", (route) => route.fulfill(route.request().isNavigationRequest() ? { contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' } : { json: { data: [] } }));
		await page.goto("http://localhost:8904/workspace/graph");
		await page.addStyleTag({ content: styles.join("\n") });
		const loadedFonts = await loadGraphDetailFonts(page);
		expect(loadedFonts.every((faces) => faces.length === 1 && faces[0].status === "loaded")).toBe(true);
		await page.addScriptTag({ content: js });
		const toolbar = await page.locator(".gg-toolbar").boundingBox();
		const collapse = await page.getByRole("button", { name: "Collapse toolbar" }).boundingBox();
		if (!toolbar || !collapse) throw new Error("Missing toolbar frame");
		expect(toolbar.x + toolbar.width).toBe(626);
		expect(collapse.x + collapse.width).toBe(626);
		expect(await page.locator(".gg-toolbar > .gg-group").evaluateAll((groups) => groups.slice(0, 2).map((group) => {
			const bounds = group.getBoundingClientRect();
			return { x: bounds.x, width: bounds.width, contained: group.scrollWidth === group.clientWidth };
		}))).toEqual([{ x: 8, width: 87, contained: true }, { x: 98, width: 73, contained: true }]);
		expect(await page.locator(".gg-stage").boundingBox()).toEqual({ x: 0, y: 32, width: 879, height: 616 });
		const rail = page.locator(".gg-strip");
		expect(await rail.boundingBox()).toEqual({ x: 849, y: 32, width: 30, height: 131 });
		for (const [index, name] of ["Histogram", "Selection", "History", "Layers", "Graphs"].entries()) {
			expect(await rail.getByRole("button", { name, exact: true }).boundingBox()).toEqual({ x: 855, y: 47 + index * 23, width: 24, height: 23 });
		}
		expect(await rail.evaluate((el) => {
			const backing = getComputedStyle(el, "::before");
			return [backing.top, backing.left, backing.width, backing.height, backing.borderLeftWidth, backing.pointerEvents];
		})).toEqual(["15px", "6px", "24px", "116px", "1px", "none"]);
		expect(await page.locator(".gg-panel").boundingBox()).toMatchObject({ x: 879, y: 47, width: 269, height: 601 });
		expect(await page.locator(".gg-panel-head").boundingBox()).toMatchObject({ y: 48, height: 24 });
		expect(await page.locator(".gg-panel-tools").boundingBox()).toMatchObject({ y: 72, height: 30 });
		for (const width of [1157, 1143]) {
			await page.setViewportSize({ width, height: width === 1157 ? 648 : 691 });
			const panel = await page.locator(".gg-panel").boundingBox();
			const corner = await page.locator(".gg-corner-right").boundingBox();
			if (!panel || !corner) throw new Error("Missing helper or zoom controls");
			expect(panel.x - corner.x - corner.width).toBe(10);
			expect(width - panel.x - panel.width).toBe(9);
			expect(corner.height).toBe(63);
			expect(corner.y + corner.height).toBe((width === 1157 ? 648 : 691) - 10);
			expect(await page.locator(".gg-corner-left").boundingBox()).toMatchObject({ x: 8, y: (width === 1157 ? 648 : 691) - 20, height: 20 });
			expect(await page.locator(".gg-corner-right button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).toEqual(["Zoom in", "Fit", "Zoom out"]);
			expect(await page.locator(".gg-zoom button").count()).toBe(3);
			const rows = await page.locator(".gg-zoom button").evaluateAll((buttons) => buttons.map((button) => {
				const box = button.getBoundingClientRect();
				return { top: box.top, bottom: box.bottom, height: box.height };
			}));
			expect(rows.map((row) => row.height)).toEqual([21, 21, 21]);
			expect(rows[0].bottom).toBe(rows[1].top);
			expect(rows[1].bottom).toBe(rows[2].top);
		}
		await page.setViewportSize({ width: 320, height: 400 });
		const narrowPanel = await page.locator(".gg-panel").boundingBox();
		const narrowStage = await page.locator(".gg-stage").boundingBox();
		if (!narrowPanel || !narrowStage) throw new Error("Missing narrow helper frame");
		expect(narrowPanel.x + narrowPanel.width).toBeLessThanOrEqual(320);
		expect(narrowStage.width).toBeGreaterThanOrEqual(150);
		for (const name of ["Selection", "History", "Layers", "Graphs", "Histogram"]) {
			await page.locator(".gg-strip").getByRole("button", { name, exact: true }).click();
			expect(await page.locator(".gg-panel").getAttribute("aria-label")).toBe(name);
		}
		await page.getByRole("button", { name: "Close helper" }).click();
		await page.locator(".gg-strip").getByRole("button", { name: "Histogram" }).click();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		await page.locator(".gg-strip").getByRole("button", { name: "History", exact: true }).click();
		expect(await page.locator(".gg-panel").getAttribute("aria-label")).toBe("History");
		await rail.getByRole("button", { name: "History", exact: true }).hover();
		const tooltip = page.locator(".gg-view-tooltip").filter({ hasText: "History" });
		await tooltip.waitFor();
		expect(await tooltip.evaluate((el) => {
			const wrapper = el.closest(".bp6-popover-transition-container");
			return wrapper && getComputedStyle(wrapper).pointerEvents;
		})).toBe("none");
		await page.getByRole("button", { name: "Close", exact: true }).click();
		await page.setViewportSize({ width: 400, height: 200 });
		for (const name of ["Zoom in", "Zoom out", "Fit", "Collapse search"]) await page.getByRole("button", { name, exact: true }).click();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		expect(await page.getByRole("button", { name: "Zoom in" }).count()).toBe(0);
		const legend = page.locator(".gg-legend");
		const chart = page.locator(".gg-chart");
		const chartBox = await chart.boundingBox();
		const legendBox = await legend.boundingBox();
		if (!chartBox || !legendBox) throw new Error("Missing Timeline columns");
		expect(chartBox.width).toBeGreaterThanOrEqual(legendBox.width - 1);
		await page.setViewportSize({ width: 1139, height: 648 });
		await page.getByRole("button", { name: "Close helper" }).click();
		expect(await page.locator(".gg-timeline-drawer").boundingBox()).toEqual({ x: 5, y: 326, width: 1129, height: 315 });
		expect(await legend.boundingBox()).toMatchObject({ x: 870, width: 263 });
	} finally {
		await browser.close();
	}
});
