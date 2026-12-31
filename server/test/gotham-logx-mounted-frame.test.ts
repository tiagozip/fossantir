import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("mounted LogX keeps its toolbar and panes within the desktop and narrow frame", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-frame-"));
	const resource: { browser?: Browser } = {};
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		resource.browser = await chromium.launch();
		const page = await resource.browser.newPage();
		await page.route("**/*", (route) => {
			const url = new URL(route.request().url());
			if (url.hostname !== "logx.test") return route.abort();
			if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:calc(100vh - 32px);margin-top:32px"></div></body></html>' });
			const data = url.pathname.endsWith("/stores")
				? Array.from({ length: 30 }, (_, index) => ({ __primaryKey: `s${index}`, city: `Distribution center ${index + 1}`, longitude: -9.14 + index / 100, latitude: 38.72 + index / 100 }))
				: url.pathname.endsWith("/products")
					? Array.from({ length: 30 }, (_, index) => ({ __primaryKey: `p${index}`, name: `Product ${index + 1}`, category: `Category ${index + 1}` }))
					: url.pathname.endsWith("/orders")
						? [{ __primaryKey: "o", product_id: "p0", quantity: 1, ordered_at: "2026-01-01", status: "placed" }]
						: [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.locator(".gx-lx-card").waitFor();
		for (const width of [1920, 701, 700, 320]) {
			await page.setViewportSize({ width, height: width === 320 ? 320 : 1080 });
			for (const name of ["Board view", "Stock levels", "Map view"]) {
				await page.getByRole("button", { name, exact: true }).click();
				for (const selector of [".gx-wb-toolbar", ".gx-lx-kpis", ".gx-lx-side", ".gx-wb-body"]) {
					expect(await page.locator(selector).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
				}
				const main = (await page.locator(".gx-lx-main").boundingBox())!;
				const side = (await page.locator(".gx-lx-side").boundingBox())!;
				if (width > 700) {
					expect(side.width).toBe(340);
					expect(side.y).toBe(main.y);
					expect(main.width).toBe(width - 340);
				} else {
					expect(side.width).toBe(width);
					expect(main.width).toBe(width);
					expect(side.y).toBeGreaterThanOrEqual(main.y + main.height);
				}
				if (name === "Board view") {
					await page.locator(".gx-lx-card").click();
					expect(await page.locator(".gx-lx-side").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
					expect((await page.locator(".gx-lx-side").boundingBox())!.width).toBe(side.width);
					await page.getByRole("button", { name: "Close details", exact: true }).click();
					await page.getByRole("button", { name: "Low stock", exact: true }).click();
					await page.getByRole("textbox", { name: "Search shipments" }).fill("unmatched-shipment");
					expect(await page.locator(".gx-wb-toolbar").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
					expect(await page.locator(".gx-lx-main").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
					await page.getByRole("button", { name: "Clear filters", exact: true }).click();
					for (const filter of ["All stores", "All categories"]) {
						await page.getByRole("button", { name: filter, exact: true }).click();
						const menu = page.locator(".gx-lx-filter-menu");
						await menu.waitFor();
						const bounds = (await menu.boundingBox())!;
						expect(bounds.x).toBeGreaterThanOrEqual(0);
						expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
						expect(bounds.y).toBeGreaterThanOrEqual(0);
						expect(bounds.y + bounds.height).toBeLessThanOrEqual(width === 320 ? 320 : 1080);
						expect(await menu.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
						expect(await menu.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
						await page.keyboard.press("Escape");
						await menu.waitFor({ state: "hidden" });
					}
				}
				if (width === 1920) {
					expect(await page.locator(".gx-wb-toolbar").boundingBox()).toMatchObject({ x: 0, y: 32, width: 1920, height: 44 });
					expect(await page.locator(".gx-lx-kpis").boundingBox()).toMatchObject({ x: 0, y: 76, width: 1920, height: 32 });
				}
			}
		}
		for (const width of [1920, 320]) {
			await page.setViewportSize({ width, height: 220 });
			await page.getByRole("button", { name: "Map view", exact: true }).click();
			const controls = (await page.locator(".gx-lx-map-controls").boundingBox())!;
			const legend = (await page.locator(".gx-lx-legend").boundingBox())!;
			expect(controls.x < legend.x + legend.width && controls.x + controls.width > legend.x && controls.y < legend.y + legend.height && controls.y + controls.height > legend.y).toBe(false);
		}
		for (const width of [1280, 701, 700, 320]) {
			await page.setViewportSize({ width, height: 160 });
			for (const name of ["Board view", "Stock levels", "Map view"]) {
				await page.getByRole("button", { name, exact: true }).click();
				expect(await page.locator(".gx-lx").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
				expect((await page.locator(".gx-wb-body").boundingBox())?.height).toBeGreaterThanOrEqual(120);
				await page.locator(".gx-lx-main").scrollIntoViewIfNeeded();
				expect(await page.locator(".gx-lx-main").isVisible()).toBe(true);
				await page.locator(".gx-lx-side").scrollIntoViewIfNeeded();
				expect(await page.locator(".gx-lx-side").isVisible()).toBe(true);
			}
		}
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
