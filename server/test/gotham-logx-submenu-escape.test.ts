import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("Escape from a stage submenu returns focus to Move to", async () => {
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
		const action = page.getByRole("menuitem", { name: "Open dossier" });
		const moveTo = page.getByRole("menuitem", { name: "Move to" });
		await action.waitFor();
		await page.waitForTimeout(350);
		await action.focus();
		const packed = page.getByRole("menuitem", { name: "Packed" });
		await packed.waitFor({ state: "hidden" });
		await moveTo.evaluate((element) => {
			element.focus();
			for (const key of ["ArrowRight", "ArrowDown"]) element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
		});
		expect(await action.evaluate((element) => element === document.activeElement)).toBe(true);
		await packed.waitFor({ state: "hidden" });
		await page.keyboard.press("ArrowUp");
		await packed.waitFor();
		expect(await moveTo.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowRight");
		await packed.waitFor();
		expect(await packed.evaluate((element) => element === document.activeElement)).toBe(true);
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["ArrowDown", "Escape", "Enter", " "]) {
				for (const type of ["keydown", "keyup"]) {
					const accepted = await packed.evaluate((element, init) => element.dispatchEvent(new KeyboardEvent(init.type, { key: init.key, bubbles: true, cancelable: true, ...init.options })), { options, key, type });
					expect(accepted).toBe(true);
					expect(await packed.evaluate((element) => element === document.activeElement)).toBe(true);
				}
			}
		}
		await page.keyboard.press("ArrowDown");
		const transit = page.getByRole("menuitem", { name: "In transit" });
		expect(await transit.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("End");
		const delivered = page.getByRole("menuitem", { name: "Delivered" });
		expect(await delivered.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await packed.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await packed.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.waitForTimeout(350);
		expect(await moveTo.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await action.isVisible()).toBe(true);
		expect(await page.locator(".gx-lx-detail").count()).toBe(1);
		await page.keyboard.press("Tab");
		expect(await action.evaluate((element) => element === document.activeElement)).toBe(true);
		for (const key of ["Tab", "Shift+Tab"]) {
			for (const _ of Array.from({ length: 10 })) {
				await moveTo.focus();
				await page.keyboard.press("ArrowRight");
				await packed.waitFor();
				await packed.focus();
				await page.keyboard.press("Escape");
				await page.keyboard.press(key);
				await page.waitForTimeout(350);
				expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest(".bp6-menu-submenu .bp6-popover-content")))) .toBe(false);
			}
		}
		await moveTo.focus();
		await packed.waitFor();
		await packed.focus();
		await page.keyboard.press("Escape");
		await moveTo.hover();
		await packed.waitFor();
		await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((element) => element.textContent === "Packed" && !element.closest("[inert]")), undefined, { timeout: 3000 });
		await packed.focus();
		expect(await packed.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await action.focus();
		await page.keyboard.press("Escape");
		await action.waitFor({ state: "hidden" });
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
