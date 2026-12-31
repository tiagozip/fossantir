import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX icon controls have hover labels and disable zoom at map limits",  async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-tooltips-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage();
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1", city: "Harbor", lat: 40, lon: 0 }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Cable", category: "Hardware" }] : path.endsWith("/orders") ? [{ __primaryKey: "1", product_id: "p", ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.locator(".gx-lx-card").first().click();
		for (const label of ["Board view", "Stock levels", "Map view", "Close details"]) {
			const button = page.getByRole("button", { name: label, exact: true });
			await button.hover();
			expect(await button.getAttribute("title")).toBe(label);
		}
		await page.getByRole("textbox", { name: "Search shipments" }).fill("Cable");
		const clear = page.getByRole("button", { name: "Clear filters" });
		await clear.hover();
		expect(await clear.getAttribute("title")).toBe("Clear filters");
		await clear.click();
		await page.getByRole("button", { name: "Map view", exact: true }).click();
		for (const label of ["Zoom in", "Zoom out", "Reset view"]) {
			const button = page.getByRole("button", { name: label, exact: true });
			await button.hover();
			expect(await button.getAttribute("title")).toBe(label);
		}
		const zoomOut = page.getByRole("button", { name: "Zoom out", exact: true });
		const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
		const reset = page.getByRole("button", { name: "Reset view", exact: true });
		for (const width of [1280, 320]) {
			await page.setViewportSize({ width, height: 720 });
			for (const direction of [zoomOut, zoomIn]) {
				const steps = direction === zoomOut ? 3 : 15;
				for (const _ of Array.from({ length: steps })) {
					await direction.click();
					await page.waitForTimeout(600);
				}
				expect(await direction.isDisabled()).toBe(true);
				expect(await (direction === zoomOut ? zoomIn : zoomOut).isEnabled()).toBe(true);
				await reset.click();
				await page.waitForTimeout(500);
				expect(await direction.isEnabled()).toBe(true);
			}
		}
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
