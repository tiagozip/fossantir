import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX outside pointer dismissal preserves subsequent keyboard focus", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-outside-pointer-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		await page.route("http://logx.test/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		for (const label of ["All stores", "All categories"]) {
			const trigger = page.getByRole("button", { name: label, exact: true });
			const search = page.getByRole("textbox", { name: "Search shipments" });
			await trigger.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await search.click();
			await page.keyboard.press("Tab");
			await page.waitForTimeout(350);
			expect(await page.getByRole("button", { name: "All stores", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
			expect(await page.locator(".gx-lx-filter-menu:visible").count()).toBe(0);
			await trigger.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await search.click();
			await page.waitForTimeout(350);
			expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		}
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 120_000);
