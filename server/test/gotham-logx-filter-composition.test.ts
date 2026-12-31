import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX filter choices ignore input-method composition keys", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-filter-composition-"));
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
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "1", city: "Harbor", lat: 40, lon: 0 }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Cable", category: "Hardware" }] : path.endsWith("/orders") ? [{ __primaryKey: "1", product_id: "p", ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		for (const [index, option] of [[0, "Harbor #1"], [1, "Hardware"]] as const) {
			const trigger = page.locator(".gx-wb-drop").nth(index);
			await trigger.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("aria-checked") === "true");
			const composing = (key: string, keyCode: number) => page.evaluate(({ key, keyCode }) => ["keydown", "keyup"].map((type) => document.activeElement?.dispatchEvent(new KeyboardEvent(type, { key, keyCode, isComposing: keyCode !== 229, bubbles: true, cancelable: true }))), { key, keyCode });
			expect(await composing("ArrowDown", 40)).toEqual([true, true]);
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-checked"))).toBe("true");
			await page.keyboard.press("ArrowDown");
			const choice = page.getByRole("menuitemradio", { name: option, exact: true });
			expect(await choice.evaluate((element) => element === document.activeElement)).toBe(true);
			for (const [key, code] of [["Enter", 13], [" ", 32], ["Enter", 229]] as const) {
				expect(await composing(key, code)).toEqual([true, true]);
				expect(await choice.evaluate((element) => element === document.activeElement && element.getAttribute("aria-checked") === "false")).toBe(true);
			}
			await page.keyboard.press("Enter");
			await page.getByRole("button", { name: "Clear filters" }).waitFor();
			await page.locator(".gx-lx-filter-menu:visible").waitFor({ state: "hidden" });
			await page.getByRole("button", { name: "Clear filters" }).click();
		}
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 120_000);
