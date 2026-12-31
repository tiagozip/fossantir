import { expect, test } from "bun:test";
import { chromium, type Page } from "playwright";

const root = `${import.meta.dir}/../..`;

const withFrame = async (run: (page: Page) => Promise<void>) => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/maverick-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!output) throw new Error("Missing browser bundle");
	const js = await output.text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/maverick.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objects/stores")) return Response.json({ data: [{ __apiName: "stores", __primaryKey: "coast", __title: "Coastal survey station", lat: 43, lon: -70 }, { __apiName: "stores", __primaryKey: "14", __title: "Harbor station", lat: 43, lon: -70 }] });
		if (path.includes("/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div class="gx-shell"><main id="root" class="gx-main"></main></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
	try {
		const page = await browser.newPage({ viewport: { width: 1154, height: 644 } });
		await page.route("https://**", (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>' }));
		await page.goto(`http://localhost:${server.port}/workspace/maverick`);
		await page.locator(".gx-mv-card").first().waitFor();
		await run(page);
	} finally {
		await browser.close();
		server.stop(true);
	}
};

test("the populated review keeps its frame controls within the stage", () => withFrame(async (page) => {
		for (const [width, height] of [[1154, 644], [1280, 720], [800, 600], [600, 380], [561, 640], [560, 600], [520, 600], [501, 640], [360, 640], [320, 540], [320, 320], [240, 640], [1440, 320]]) {
			await page.setViewportSize({ width, height });
			const frame = await page.evaluate(() => {
				const selectors = [".gx-mv-panel", ".gx-mv-panel-head", ".gx-mv-panel-bar", ".gx-mv-context", ".gx-mv-panel-foot", ".gx-mv-stage", ".gx-mv-hud-bar", ".gx-mv-transport", ".gx-mv-strip"];
				return selectors.map((selector) => {
					const element = document.querySelector(selector);
					if (!element) throw new Error(`Missing ${selector}`);
					const box = element.getBoundingClientRect();
					return { selector, height: box.height, width: box.width, overflow: element.scrollWidth > element.clientWidth + 1, right: box.right, bottom: box.bottom };
				});
			});
			for (const element of frame) {
				if (element.selector !== ".gx-mv-strip") expect({ width, height, selector: element.selector, overflow: element.overflow }).toMatchObject({ overflow: false });
				expect(element.right).toBeLessThanOrEqual(width + 1);
				if (width > 500 || height >= 540) expect(element.bottom).toBeLessThanOrEqual(height + 1);
			}
			const titleContained = await page.evaluate(() => {
				const toolbar = document.querySelector(".gx-mv-hud-bar")?.getBoundingClientRect();
				const title = document.querySelector(".gx-mv-hud-title")?.getBoundingClientRect();
				return Boolean(toolbar && title && title.top >= toolbar.top && title.bottom <= toolbar.bottom);
			});
			expect({ width, height, titleContained }).toMatchObject({ titleContained: true });
			const boxes = await page.evaluate(() => {
				const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
				const canvas = rect(".gx-mv-canvas");
				const legend = rect(".gx-mv-legend");
				const hud = rect(".gx-mv-hud-left");
				const north = rect(".gx-mv-north");
				const entries = [...document.querySelectorAll(".gx-mv-legend-row")].map((element) => element.getBoundingClientRect());
				if (!canvas || !legend || !hud || !north) throw new Error("Missing frame overlay");
				return {
					contained: legend.top >= canvas.top - 1 && legend.left >= canvas.left - 1 && legend.right <= canvas.right + 1,
					separate:
						canvas.width < 320 ||
						((legend.left >= hud.right || legend.top >= hud.bottom || legend.bottom <= hud.top) &&
							(legend.left >= north.right || legend.right <= north.left || legend.top >= north.bottom || legend.bottom <= north.top)),
					width: legend.width,
					entries: entries.every((entry) => entry.width > 80 && entry.left >= legend.left && entry.right <= legend.right),
				};
			});
			expect({ width, height, ...boxes }).toMatchObject({ contained: true, separate: true, entries: true });
			expect(boxes.width).toBeGreaterThanOrEqual(133);
			if (height === 320) {
				const aircraft = page.locator(".gx-mv-legend label").filter({ hasText: "Aircraft" });
				await aircraft.click();
				expect(await aircraft.getByRole("checkbox").isChecked()).toBe(false);
				await aircraft.click();
			}
			if (width <= 320) {
				const button = page.locator(".gx-mv-transport").getByRole("button", { name: "Confirm", exact: true });
				await button.click({ trial: true });
				await page.getByRole("button", { name: "Open dossier" }).click({ trial: true });
				const panelBar = await page.locator(".gx-mv-panel-bar").boundingBox();
				const show = await page.locator(".gx-mv-panel-bar").getByRole("button", { name: /All images/ }).boundingBox();
				if (!panelBar || !show) throw new Error("Missing compact panel toolbar");
				expect(show.x + show.width).toBeLessThanOrEqual(panelBar.x + panelBar.width + 1);
			}
		}
}), 120000);

test("short populated reviews preserve bars and reachable imagery", () => withFrame(async (page) => {
		for (const [width, height] of [[561, 168], [1154, 148], [1154, 168], [1154, 208]]) {
			await page.setViewportSize({ width, height });
			const frame = await page.evaluate(() => {
				const heightOf = (selector: string) => {
					const element = document.querySelector(selector);
					if (!element) throw new Error(`Missing ${selector}`);
					return element.getBoundingClientRect().height;
				};
				return { head: heightOf(".gx-mv-panel-head"), bar: heightOf(".gx-mv-panel-bar"), context: heightOf(".gx-mv-context"), foot: heightOf(".gx-mv-panel-foot"), canvas: heightOf(".gx-mv-canvas") };
			});
			expect({ width, height, ...frame }).toMatchObject({ head: 40, bar: 40, context: 32, foot: 36 });
			expect(frame.canvas).toBeGreaterThanOrEqual(128);
			await page.locator(".gx-mv-legend-toggle").click({ trial: true });
			await page.getByRole("button", { name: "Open dossier" }).click({ trial: true });
		}
}), 120000);

test("review popovers stay within the viewport with reachable last commands", () => withFrame(async (page) => {
		for (const [width, height] of [[1154, 644], [600, 380], [360, 640], [320, 320], [320, 200], [1154, 200], [320, 120], [1154, 120]]) {
			await page.setViewportSize({ width, height });
			for (const name of ["Actions", "All images", "Classification"]) {
				const trigger = name === "Classification" ? page.locator(".gx-mv-card-body .gx-mv-select") : page.getByRole("button", { name, exact: true });
				const label = await trigger.textContent();
				await trigger.click();
				const menu = page.locator(".bp6-popover-content .bp6-menu");
				await menu.waitFor({ state: "visible" });
				await page.locator(".bp6-popover-transition-container.bp6-popover-enter-done").waitFor();
				const bounds = await menu.boundingBox();
				if (!bounds) throw new Error("Missing panel menu");
				expect(bounds.x).toBeGreaterThanOrEqual(0);
				expect(bounds.y).toBeGreaterThanOrEqual(0);
				expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
				expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
				if (height === 120) {
					const lastItem = menu.getByRole("menuitem").last();
					await lastItem.click({ trial: true });
					const itemBounds = await lastItem.boundingBox();
					if (!itemBounds) throw new Error("Missing last menu command");
					expect(itemBounds.y).toBeGreaterThanOrEqual(0);
					expect(itemBounds.y + itemBounds.height).toBeLessThanOrEqual(height);
				}
				await page.keyboard.press("Escape");
				await page.locator(".bp6-popover-transition-container").waitFor({ state: "detached" });
				await page.waitForFunction((expected) => expected !== null && document.activeElement?.textContent?.includes(expected), label);
			}
		}
}), 120000);

test("empty reviews reserve bars and keep recovery reachable", () => withFrame(async (page) => {
		await page.setViewportSize({ width: 1154, height: 644 });
		await page.getByRole("button", { name: "All images", exact: true }).click();
		await page.locator(".bp6-menu").getByText("Reviewed", { exact: true }).click();
		await page.getByText("No images match this view", { exact: true }).waitFor();
		for (const [width, height] of [[1154, 612], [800, 568], [600, 348], [360, 608], [1440, 288]]) {
			await page.setViewportSize({ width, height });
			const frame = await page.evaluate(() => {
				const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
				const bar = rect(".gx-mv-hud-bar");
				const transport = rect(".gx-mv-transport");
				const strip = rect(".gx-mv-strip");
				const stage = rect(".gx-mv-stage");
				const empty = rect(".gx-mv-stage > .bp6-non-ideal-state");
				if (!bar || !transport || !strip || !stage || !empty) throw new Error("Missing empty view frame");
				return { bar, transport, strip, stage, empty };
			});
			expect({ width, height, bar: frame.bar.height, transport: frame.transport.height, strip: frame.strip.height }).toMatchObject({ bar: 40, transport: 40, strip: 92 });
			expect(frame.strip.bottom).toBeLessThanOrEqual(height + 1);
			expect(frame.strip.right).toBeLessThanOrEqual(width + 1);
			expect(frame.empty.bottom).toBeLessThanOrEqual(frame.transport.top + 1);
		}
		for (const [width, height] of [[1154, 168], [561, 168], [1154, 148]]) {
			await page.setViewportSize({ width, height });
			const frame = await page.evaluate(() => {
				const heightOf = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().height ?? -1;
				return { head: heightOf(".gx-mv-panel-head"), bar: heightOf(".gx-mv-panel-bar"), empty: heightOf(".gx-mv-stage > .bp6-non-ideal-state") };
			});
			expect({ width, height, head: frame.head, bar: frame.bar }).toMatchObject({ head: 40, bar: 40 });
			expect(frame.empty).toBeGreaterThanOrEqual(80);
			await page.getByRole("button", { name: "Show all images", exact: true }).click({ trial: true });
		}
}), 120000);

test("loading and failure frames preserve retry access in short windows", () => withFrame(async (page) => {
		await page.setViewportSize({ width: 320, height: 288 });
		await page.route("**/objects/stores*", (route) => route.fulfill({ status: 503 }));
		await page.reload();
		await page.getByText("Could not load images", { exact: true }).waitFor();
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		const loading = await page.locator(".gx-mv-loading").boundingBox();
		const retryBounds = await retry.boundingBox();
		if (!loading || !retryBounds) throw new Error("Missing loading error container");
		expect(loading.height).toBe(288);
		expect(retryBounds.y).toBeGreaterThanOrEqual(0);
		expect(retryBounds.y + retryBounds.height).toBeLessThanOrEqual(288);
		for (const [width, height] of [[1154, 160], [1154, 100], [320, 120], [320, 80]]) {
			await page.setViewportSize({ width, height });
			await retry.click({ trial: true });
			const bounds = await retry.boundingBox();
			if (!bounds) throw new Error("Missing Retry control");
			expect({ width, height, retryContained: bounds.y >= 0 && bounds.y + bounds.height <= height }).toMatchObject({ retryContained: true });
		}
		await page.setViewportSize({ width: 320, height: 288 });
		const gate = Promise.withResolvers<void>();
		await page.unroute("**/objects/stores*");
		await page.route("**/objects/stores*", async (route) => {
			await gate.promise;
			await route.fulfill({ json: { data: [] } });
		});
		await retry.click();
		await page.getByRole("status", { name: "Loading images" }).waitFor();
		expect(await page.locator(".gx-mv-loading").evaluate((element) => element.getBoundingClientRect().height)).toBe(288);
		gate.resolve();
		await page.getByText("No image selected", { exact: true }).waitFor();
}), 120000);
