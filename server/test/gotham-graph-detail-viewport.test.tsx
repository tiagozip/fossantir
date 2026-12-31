import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { loadGraphDetailFonts } from "./graph-detail-fonts";

const root = new URL("../../", import.meta.url);

test("wraps toolbar groups without clipping detail controls at a narrow desktop viewport", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const styles = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
		await page.route("http://localhost:8905/**", (route) => {
			if (new URL(route.request().url()).pathname === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8905/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${styles}` });
		await page.addScriptTag({ content: js });
		await loadGraphDetailFonts(page);
		const toolbar = page.locator(".gg-toolbar");
		expect(await toolbar.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, height: el.getBoundingClientRect().height, wraps: getComputedStyle(el).flexWrap }))).toEqual({ scrollWidth: 286, clientWidth: 286, height: 118, wraps: "wrap" });
		for (const label of ["Layout", "Layers", "Add text", "Link selected objects", "Node color", "Node size", "Link color", "Link style", "Link width", "Collapse toolbar"]) {
			const button = toolbar.getByRole("button", { name: label, exact: true });
			expect(await button.isVisible()).toBe(true);
			expect(await button.evaluate((el) => {
				const buttonBounds = el.getBoundingClientRect();
				const toolbarBounds = el.closest(".gg-toolbar")?.getBoundingClientRect();
				return !!toolbarBounds && buttonBounds.left >= toolbarBounds.left && buttonBounds.right <= toolbarBounds.right && buttonBounds.bottom <= toolbarBounds.bottom;
			})).toBe(true);
		}
		await page.setViewportSize({ width: 1157, height: 648 });
		expect(await toolbar.evaluate((el) => {
			const bounds = el.getBoundingClientRect();
			const finder = el.parentElement?.querySelector(".gg-find")?.getBoundingClientRect();
			return { width: bounds.width, finderOffset: finder && finder.top - bounds.top, wraps: getComputedStyle(el).flexWrap };
		})).toEqual({ width: 618, finderOffset: 49, wraps: "nowrap" });
		const collapse = toolbar.getByRole("button", { name: "Collapse toolbar" });
		await collapse.press("Enter");
		const expand = toolbar.getByRole("button", { name: "Expand toolbar" });
		await expand.focus();
		expect(await expand.evaluate((el) => ({
			width: el.getBoundingClientRect().width,
			containerWidth: el.parentElement?.clientWidth,
			inset: getComputedStyle(el).outlineOffset,
		}))).toEqual({ width: 30, containerWidth: 30, inset: "-2px" });
		await expand.press("Enter");
		await page.setViewportSize({ width: 900, height: 600 });
		expect(await toolbar.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
		await page.setViewportSize({ width: 768, height: 600 });
		const rail = await page.locator(".gg-strip").boundingBox();
		const bounds = await toolbar.boundingBox();
		if (!rail || !bounds) throw new Error("Missing toolbar or helper rail");
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(rail.x);
		expect(await toolbar.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
		await page.setViewportSize({ width: 600, height: 480 });
		expect(await toolbar.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
		await page.setViewportSize({ width: 320, height: 400 });
		expect(await toolbar.evaluate((el) => ({ overflow: getComputedStyle(el).overflowX, wraps: getComputedStyle(el).flexWrap }))).toEqual({ overflow: "auto", wraps: "nowrap" });
	} finally {
		await browser.close();
	}
});
