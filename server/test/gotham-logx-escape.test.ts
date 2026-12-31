import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("Escape closes the Details pane and returns focus to the card", async () => {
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
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon", lon: -9.1, lat: 38.7 }, { __primaryKey: "t", city: "Porto", lon: -8.6, lat: 41.1 }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }, { __primaryKey: "q", name: "Kettle", category: "Home" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const card = page.locator(".gx-lx-card").first();
		await card.waitFor();
		const detail = page.locator(".gx-lx-detail");
		expect(await detail.count()).toBe(0);
		await page.keyboard.press("Escape");
		await card.click();
		expect(await detail.count()).toBe(1);
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			const accepted = await card.evaluate((element, options) => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options })), options);
			expect(accepted).toBe(true);
			expect(await detail.count()).toBe(1);
		}
		await page.keyboard.press("Escape");
		expect(await detail.count()).toBe(0);
		expect(await card.evaluate((element) => element === document.activeElement)).toBe(true);
		await card.click();
		await page.locator(".gx-wb-search input").focus();
		await page.keyboard.press("Escape");
		expect(await detail.count()).toBe(1);
		await page.locator('[aria-label="Store"], .gx-wb-drop').first().click();
		await page.keyboard.press("Escape");
		expect(await detail.count()).toBe(1);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
