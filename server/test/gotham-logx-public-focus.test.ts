import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX public snapshot clearing filters keeps keyboard focus on a visible control", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-public-focus-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.route("http://logx.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" data-public-token="snapshot"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1", city: "Lisbon" }, { __primaryKey: "2", city: "Faro" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Cable", category: "Hardware" }, { __primaryKey: "q", name: "Tent", category: "Camping" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		for (const width of [1280, 320]) {
			await page.setViewportSize({ width, height: 720 });
			expect(await page.getByRole("textbox", { name: "Search shipments" }).count()).toBe(0);
			await page.getByRole("button", { name: "All stores", exact: true }).click();
			await page.getByRole("menuitemradio", { name: "Lisbon #1", exact: true }).click();
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden" });
			await page.waitForTimeout(350);
			const clear = page.getByRole("button", { name: "Clear filters", exact: true });
			await clear.focus();
			await page.keyboard.press("Enter");
			await clear.waitFor({ state: "hidden" });
			expect(await page.getByRole("button", { name: "All stores", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
			expect(await page.locator(".gx-lx-card").count()).toBe(1);
		}
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
