import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("map legend stays inside a narrow map pane with intact color keys", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 600, height: 768 } });
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark"><div class="gx-lx-map" style="width:260px;height:240px;flex:none">
				<div class="gx-map"><div class="gx-map-gl"></div><div class="gx-map-ui"><div class="gx-lx-map-controls"><button aria-label="Zoom in">+</button><button aria-label="Zoom out">−</button><button aria-label="Reset view">Reset</button></div></div></div>
				<div class="gx-lx-legend"><span><i class="gx-lx-dot-store"></i>Store</span><span><i class="gx-lx-dot-low"></i>Store with low stock</span><span><i class="gx-lx-dot-transit"></i>In transit</span></div>
			</div></body></html>
		`);
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await css(path) });
		}
		await page.locator(".gx-lx-map-controls").evaluate((controls) => {
			for (const button of controls.querySelectorAll("button")) {
				button.addEventListener("click", () => button.setAttribute("data-clicked", "true"));
			}
		});
		for (const name of ["Zoom in", "Zoom out", "Reset view"]) {
			const control = page.getByRole("button", { name, exact: true });
			await control.click();
			expect(await control.getAttribute("data-clicked")).toBe("true");
		}
		const bounds = await page.locator(".gx-lx-map").evaluate((pane) => {
			const map = pane.getBoundingClientRect();
			const legend = pane.querySelector(".gx-lx-legend")!.getBoundingClientRect();
			return { right: legend.right, limit: map.right - 12, width: legend.width, height: legend.height };
		});
		expect(bounds.right).toBeLessThanOrEqual(bounds.limit);
		expect(bounds.height).toBeGreaterThan(32);
		for (const key of await page.locator(".gx-lx-legend i").all()) {
			expect((await key.boundingBox())?.width).toBe(10);
		}
	} finally {
		await browser.close();
	}
});

test("narrow workspace keeps main and side panes reachable without changing the desktop frame", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 768 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark"><div class="gx-lx gx-wb" style="height:100vh"><div class="gx-wb-body"><div class="gx-lx-main"><div class="gx-lx-map">Map</div></div><div class="gx-lx-side"><div class="gx-lx-side-head">Details</div><div class="gx-lx-side-head">Stores</div><div class="gx-lx-stores">${Array.from({ length: 15 }, (_, i) => `<button class="gx-lx-store-row">Store ${i + 1}</button>`).join("")}</div></div></div></div></body></html>`);
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await css(path) });
		}
		const main = page.locator(".gx-lx-main");
		const aside = page.locator(".gx-lx-side");
		const body = page.locator(".gx-wb-body");
		expect((await main.boundingBox())?.width).toBe(320);
		expect((await main.boundingBox())?.height).toBeGreaterThanOrEqual(240);
		expect((await aside.boundingBox())?.width).toBe(320);
		expect((await aside.boundingBox())!.y).toBeGreaterThanOrEqual((await main.boundingBox())!.y + (await main.boundingBox())!.height);
		expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
		await page.getByRole("button", { name: "Store 15" }).scrollIntoViewIfNeeded();
		expect(await page.getByRole("button", { name: "Store 15" }).isVisible()).toBe(true);
		await page.getByRole("button", { name: "Store 15" }).click();
		await page.setViewportSize({ width: 320, height: 320 });
		expect(await body.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
		expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
		await page.getByRole("button", { name: "Store 15" }).scrollIntoViewIfNeeded();
		expect(await page.getByRole("button", { name: "Store 15" }).isVisible()).toBe(true);
		await page.getByRole("button", { name: "Store 15" }).click();
		await page.setViewportSize({ width: 700, height: 768 });
		expect((await main.boundingBox())?.width).toBe(700);
		expect((await aside.boundingBox())?.width).toBe(700);
		expect((await aside.boundingBox())!.y).toBeGreaterThanOrEqual((await main.boundingBox())!.y + (await main.boundingBox())!.height);
		await page.setViewportSize({ width: 701, height: 768 });
		expect((await aside.boundingBox())?.width).toBe(340);
		expect((await main.boundingBox())?.width).toBe(361);
		expect((await aside.boundingBox())?.y).toBe((await main.boundingBox())?.y);
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect((await aside.boundingBox())?.width).toBe(340);
		expect((await aside.boundingBox())?.y).toBe((await main.boundingBox())?.y);
		expect((await main.boundingBox())?.width).toBe(1580);
	} finally {
		await browser.close();
	}
});

test("search fits alongside filters in a very narrow toolbar", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 200, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark" style="margin:0"><div class="gx-lx gx-wb"><div class="gx-wb-toolbar"><div class="gx-wb-search bp6-input-group"><input class="bp6-input" aria-label="Search shipments"></div><span class="gx-wb-label">Store</span><button class="bp6-button gx-wb-drop">${"A".repeat(90)}</button><span class="gx-lx-saved">${"S".repeat(90)}</span><div class="bp6-button-group gx-wb-view"><button class="bp6-button">Board</button><button class="bp6-button">Stock</button><button class="bp6-button">Map</button></div></div></div></body></html>`);
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await css(path) });
		}
		const toolbar = page.locator(".gx-wb-toolbar");
		expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await page.getByRole("textbox", { name: "Search shipments" }).fill("shipment");
		expect(await page.getByRole("textbox", { name: "Search shipments" }).inputValue()).toBe("shipment");
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect((await page.locator(".gx-wb-search").boundingBox())?.width).toBe(210);
		expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
	} finally {
		await browser.close();
	}
});

test("long saved status remains inside the narrow toolbar", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 240, height: 400 } });
		const status = "S".repeat(120);
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark" style="margin:0"><div class="gx-lx gx-wb"><div class="gx-wb-toolbar"><span class="gx-lx-saved">${status}</span></div></div></body></html>`);
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await css(path) });
		}
		const toolbar = page.locator(".gx-wb-toolbar");
		expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		expect(await page.locator(".gx-lx-saved").textContent()).toBe(status);
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect((await toolbar.boundingBox())?.height).toBe(44);
	} finally {
		await browser.close();
	}
});

test("very long KPI values remain inside the narrow frame", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 240, height: 400 } });
		await page.setContent(`<html class="bp6-dark"><body class="bp6-dark" style="margin:0"><div class="gx-lx gx-wb"><div class="gx-lx-kpis"><span class="gx-lx-kpi">On-time delivery<strong>${"9".repeat(80)}</strong></span></div></div></body></html>`);
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await css(path) });
		}
		const kpis = page.locator(".gx-lx-kpis");
		expect(await kpis.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		expect(await kpis.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
		expect((await kpis.boundingBox())!.height).toBeGreaterThan(32);
	} finally {
		await browser.close();
	}
});

const css = async (path: string) =>
	Bun.file(new URL(`../../${path}`, import.meta.url)).text();

test("logx toolbar and kpis wrap without clipping in a narrow workspace", async () => {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 768 } });
		await page.setContent(`
			<html class="bp6-dark"><body class="bp6-dark"><div class="gx-lx gx-wb">
				<div class="gx-wb-toolbar">
					<div class="gx-wb-search bp6-input-group"><input class="bp6-input" aria-label="Search shipments"></div>
					<span class="gx-wb-label">Store</span>
					<button class="bp6-button gx-wb-drop">A very long store name that should wrap without expanding the toolbar #12345</button>
					<span class="gx-wb-sep"></span>
					<span class="gx-wb-label">Category</span>
					<button class="bp6-button gx-wb-drop">A very long product category name that should wrap without expanding the toolbar</button>
					<button class="gx-wb-tool" aria-label="Clear filters">×</button>
					<span class="gx-toolbar-spacer"></span>
					<span class="gx-lx-saved">Saved</span>
					<span class="gx-wb-label">View</span>
					<div class="bp6-button-group gx-wb-view">
						<button class="bp6-button">Board</button><button class="bp6-button">Stock</button><button class="bp6-button">Map</button>
					</div>
					<span class="gx-wb-sep"></span>
					<button class="bp6-button gx-wb-btn gx-bordered">Low stock</button>
				</div>
				<div class="gx-lx-kpis">${["On-time delivery", "Open orders", "In transit", "Low stock lines", "Stores"].map((name) => `<span class="gx-lx-kpi">${name}<strong>120000</strong></span>`).join("")}</div>
			</div></body></html>
		`);
		for (const path of [
			"node_modules/@blueprintjs/core/lib/css/blueprint.css",
			"web/gotham/gotham.css",
			"web/gotham/logx.css",
		]) {
			await page.addStyleTag({ content: await css(path) });
		}
		await page.locator(".gx-lx").evaluate((app) => {
			(app as HTMLElement).style.height = "100vh";
			const body = document.createElement("div");
			body.className = "gx-wb-body";
			body.innerHTML = '<div class="gx-lx-main" style="min-height:240px">Main</div>';
			app.append(body);
		});
		const toolbar = page.locator(".gx-wb-toolbar");
		const kpis = page.locator(".gx-lx-kpis");
		const fits = (el: Element) => el.scrollWidth <= el.clientWidth;
		expect(await toolbar.evaluate(fits)).toBe(true);
		const names = page.locator(".gx-wb-drop");
		const right = (el: Element) => el.getBoundingClientRect().right;
		expect(await names.nth(0).evaluate(right)).toBeLessThanOrEqual(800);
		expect(await names.nth(1).evaluate(right)).toBeLessThanOrEqual(800);
		await page.getByRole("button", { name: "Low stock" }).click();
		await page.setViewportSize({ width: 600, height: 768 });
		expect(await kpis.evaluate(fits)).toBe(true);
		await page.setViewportSize({ width: 320, height: 768 });
		expect(await toolbar.evaluate(fits)).toBe(true);
		expect(await kpis.evaluate(fits)).toBe(true);
		expect((await kpis.boundingBox())?.height).toBeGreaterThan(32);
		await page.setViewportSize({ width: 320, height: 200 });
		expect((await page.locator(".gx-wb-body").boundingBox())!.height).toBeGreaterThanOrEqual(120);
		expect(await kpis.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
		await page.locator(".gx-lx-main").scrollIntoViewIfNeeded();
		expect(await page.locator(".gx-lx-main").isVisible()).toBe(true);
		await page.setViewportSize({ width: 1920, height: 1080 });
		expect((await toolbar.boundingBox())?.height).toBe(44);
		expect((await kpis.boundingBox())?.height).toBe(32);
	} finally {
		await browser.close();
	}
});
