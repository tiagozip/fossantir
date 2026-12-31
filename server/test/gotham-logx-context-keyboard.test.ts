import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("keyboard context menu focuses its first command", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-drag-"));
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
		await page.route("http://logx.test/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			if (request.method() === "POST") return route.fulfill({ json: { id: "board-1", title: "LogX board", stages: {}, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "3", city: "Lisbon", lon: -9.1, lat: 38.7 }] : path.endsWith("/products") ? [{ __primaryKey: "36", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "36", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').first();
		await card.waitFor();
		expect(await page.locator(".gx-lx-detail").count()).toBe(0);
		await card.focus();
		await page.keyboard.press("Shift+F10");
		const moveTo = page.getByRole("menuitem", { name: "Move to" });
		await moveTo.waitFor();
		await page.waitForTimeout(350);
		expect(await moveTo.evaluate((element) => element === document.activeElement)).toBe(true);
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["ArrowDown", "ArrowRight", "Escape", "Enter", " "]) {
				for (const type of ["keydown", "keyup"]) {
					const accepted = await moveTo.evaluate((element, init) => element.dispatchEvent(new KeyboardEvent(init.type, { key: init.key, bubbles: true, cancelable: true, ...init.options })), { options, key, type });
					expect(accepted).toBe(true);
					expect(await moveTo.evaluate((element) => element === document.activeElement)).toBe(true);
				}
			}
		}
		await page.keyboard.press("ArrowDown");
		const dossier = page.getByRole("menuitem", { name: "Open dossier" });
		expect(await dossier.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		const graph = page.getByRole("menuitem", { name: "Add to graph" });
		expect(await graph.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await moveTo.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await moveTo.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await dossier.waitFor({ state: "hidden" });
		await card.focus();
		await page.keyboard.press("ContextMenu");
		await moveTo.waitFor();
		const search = page.getByRole("textbox", { name: "Search shipments" });
		await search.focus();
		await page.waitForTimeout(350);
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		await dossier.focus();
		await page.keyboard.press("Escape");
		await dossier.waitFor({ state: "hidden" });
		await card.focus();
		await page.keyboard.press("Shift+F10");
		await dossier.waitFor();
		await dossier.focus();
		await page.waitForTimeout(350);
		expect(await dossier.evaluate((element) => element === document.activeElement)).toBe(true);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
