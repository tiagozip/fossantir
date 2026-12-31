import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("card context menus open with the keyboard and Escape preserves card focus", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-context-focus-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage();
		await page.route("http://logx.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Harbor", lat: 40, lon: 0 }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Cable", category: "Hardware" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const card = page.locator(".gx-lx-card").first();
		await card.focus();
		await page.keyboard.press("Shift+F10");
		const action = page.getByRole("menuitem", { name: "Open dossier", exact: true });
		await action.waitFor({ timeout: 3000 });
		expect(await page.locator(".gx-lx-detail").count()).toBe(1);
		await page.keyboard.press("Escape");
		await action.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await card.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-lx-detail").count()).toBe(1);
		for (const key of ["ContextMenu", "Shift+F10"]) {
			for (const attempt of Array.from({ length: 10 }, (_, index) => index)) {
				await page.keyboard.press(key);
				await action.waitFor({ timeout: 3000 });
				await page.evaluate(() => document.querySelector<HTMLButtonElement>(".gx-lx-card")?.focus());
				await page.keyboard.press("Escape");
				await action.waitFor({ state: "hidden", timeout: 3000 });
				await page.waitForTimeout(350);
				expect({ key, attempt, focused: await card.evaluate((element) => element === document.activeElement) }).toEqual({ key, attempt, focused: true });
				expect(await page.locator(".gx-lx-detail").count()).toBe(1);
			}
		}
		await card.click({ button: "right" });
		await action.waitFor();
		await action.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press("Tab");
		await page.waitForTimeout(350);
		expect(await page.evaluate(() => document.activeElement === document.body || Boolean(document.activeElement?.closest(".bp6-popover")))).toBe(false);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
