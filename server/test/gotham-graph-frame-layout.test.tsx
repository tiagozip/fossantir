import { expect, test } from "bun:test";
import { Button } from "@blueprintjs/core";
import { createRequire } from "node:module";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const root = new URL("../../", import.meta.url);

test("registers the floating toolbar without moving the finder", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div style="height:32px"></div><div class="gg-graph" style="height:616px"><div class="gg-stage"><div class="gg-top"><div class="gg-toolbar"></div><div class="gg-find"><span class="bp6-popover-target"></span><button class="bp6-button bp6-small" aria-label="Collapse search"></button></div></div><div class="gg-corner gg-corner-left"><button class="bp6-button">Table</button></div><div class="gg-corner gg-corner-right"><button class="bp6-button">Zoom</button></div></div></div></body></html>`);
		const toolbar = await page.locator(".gg-toolbar").boundingBox();
		const finder = await page.locator(".gg-find").boundingBox();
		expect(toolbar).toMatchObject({ x: 8, y: 47, width: 618, height: 39 });
		expect(finder).toMatchObject({ x: 8, y: 96, width: 222, height: 28 });
		const toggle = page.getByRole("button", { name: "Collapse search" });
		expect(await toggle.boundingBox()).toMatchObject({ x: 204, width: 25 });
		expect(await toggle.evaluate((el) => [getComputedStyle(el).borderLeftWidth, getComputedStyle(el, "::after").height, getComputedStyle(el, "::after").borderLeftWidth])).toEqual(["0px", "14px", "1px"]);
		const left = await page.locator(".gg-corner-left").boundingBox();
		const right = await page.locator(".gg-corner-right").boundingBox();
		if (!left || !right) throw new Error("Missing canvas controls");
		expect([left.x, left.y + left.height, right.x + right.width, right.y + right.height]).toEqual([8, 648, 1147, 638]);
	} finally {
		await browser.close();
	}
});

test("places the Histogram panel at the native x879 y47 with a right rule at x1147", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div style="height:32px"></div><div class="gg-graph" style="height:616px"><div class="gg-stage"></div><div class="gg-strip"></div><aside class="gg-panel"></aside></div></body></html>`);
		const panel = await page.locator(".gg-panel").boundingBox();
		const rail = await page.locator(".gg-strip").boundingBox();
		expect(panel).toMatchObject({ x: 879, y: 47, width: 269 });
		expect(rail).toMatchObject({ x: 849, width: 30 });
		expect(panel && panel.x + panel.width).toBe(1148);
	} finally {
		await browser.close();
	}
});

test("narrows the helper panel when a graph node is selected", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div style="height:32px"></div><div class="gg-graph" style="height:659px"><div class="gg-stage"><svg class="gg-node gg-selected"></svg></div><div class="gg-strip"></div><aside class="gg-panel"></aside></div></body></html>`);
		const panel = await page.locator(".gg-panel").boundingBox();
		const rail = await page.locator(".gg-strip").boundingBox();
		expect(panel).toMatchObject({ x: 900, y: 47, width: 238 });
		expect(rail).toMatchObject({ x: 870, width: 30 });
		expect(panel && panel.x + panel.width).toBe(1138);
		await page.locator(".gg-node").evaluate((node) => node.classList.remove("gg-selected"));
		expect(await page.locator(".gg-panel").boundingBox()).toMatchObject({ x: 865, width: 269 });
	} finally {
		await browser.close();
	}
});

test("keeps helper rail on the canvas rather than a continuous panel", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div class="gg-graph" style="width:400px;height:300px"><div class="gg-stage"></div><div class="gg-strip"></div><aside class="gg-panel"></aside></div></body></html>`);
		const rail = await page.locator(".gg-strip").evaluate((el) => {
			const style = getComputedStyle(el);
			return { width: el.getBoundingClientRect().width, background: style.backgroundColor, border: style.borderLeftWidth };
		});
		expect(rail).toEqual({ width: 30, background: "rgba(0, 0, 0, 0)", border: "0px" });
	} finally {
		await browser.close();
	}
});

test("keeps Finder controls reachable beside a helper in narrow frames", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark"><div class="gg-graph" style="width:400px;height:300px"><div class="gg-stage"><div class="gg-top"><div class="gg-find"><div class="bp6-popover-target"><input class="bp6-input" aria-label="Find objects" /></div><button class="bp6-button" aria-label="Collapse search">x</button></div></div></div><div class="gg-strip"></div><aside class="gg-panel"></aside></div></body></html>`);
		const stage = await page.locator(".gg-stage").boundingBox();
		const finder = await page.locator(".gg-find").boundingBox();
		const collapse = await page.getByRole("button", { name: "Collapse search" }).boundingBox();
		if (!stage || !finder || !collapse) throw new Error("Missing Finder frame");
		expect(finder.x + finder.width).toBeLessThanOrEqual(stage.x + stage.width);
		expect(collapse.x + collapse.width).toBeLessThanOrEqual(stage.x + stage.width);
		await page.getByRole("button", { name: "Collapse search" }).click();
	} finally {
		await browser.close();
	}
});

test("keeps timeline metadata and close control inside the fixed header", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
		const styles = await Promise.all([
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/graph.css",
		].map((path) => Bun.file(new URL(path, root)).text()));
		const markup = renderToStaticMarkup(
			<div className="gg-graph" style={{ width: 320, height: 380 }}>
				<div className="gg-stage">
					<section className="gg-drawer gg-timeline-drawer">
						<header>
							<strong>Timeline</strong>
							<span className="gg-sub">Showing 2025-01-01 to 2026-12-31</span>
							<span className="gg-sub gg-push">Bin size: years</span>
							<Button variant="minimal" size="small" aria-label="Close" text="Close" />
						</header>
					</section>
				</div>
			</div>,
		);
		await page.setContent(`<html class="bp6-dark"><head><style>${styles.join("\n")}</style></head><body class="bp6-dark">${markup}</body></html>`);
		const borders = await page.locator(".gg-timeline-drawer").evaluate((drawer) => {
			const style = getComputedStyle(drawer);
			return [style.borderTopColor, style.boxShadow, style.borderRightColor, style.borderBottomColor, style.borderRightWidth];
		});
		expect(borders).toEqual(["rgb(57, 60, 65)", "rgb(61, 64, 70) 0px 1px 0px 0px inset", "rgb(60, 63, 69)", "rgb(86, 90, 95)", "1px"]);
		for (const width of [320, 480, 1123]) {
			await page.locator(".gg-graph").evaluate((el, value) => { (el as HTMLElement).style.width = `${value}px`; }, width);
			const bounds = await page.locator("header").evaluate((header) => {
				const box = header.getBoundingClientRect();
				return [...header.children].map((child) => {
					const r = child.getBoundingClientRect();
					return { contained: r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom };
				});
			});
			expect(bounds.every(({ contained }: { contained: boolean }) => contained)).toBe(true);
			await page.getByRole("button", { name: "Close", exact: true }).click();
		}
	} finally {
		await browser.close();
	}
});
