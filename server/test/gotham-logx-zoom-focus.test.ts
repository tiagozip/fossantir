import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("LogX keyboard zoom reaching a limit keeps focus on Reset view", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-zoom-focus-"));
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
		await page.getByRole("button", { name: "Map view", exact: true }).click();
		const reset = page.getByRole("button", { name: "Reset view", exact: true });
		for (const [label, steps] of [["Zoom out", 3], ["Zoom in", 15]] as const) {
			const zoom = page.getByRole("button", { name: label, exact: true });
			await zoom.focus();
			for (let step = 1; step <= steps; step++) {
				await page.keyboard.press("Enter");
				await page.waitForTimeout(650);
				const expectedFocus = step === steps ? reset : zoom;
				expect(await expectedFocus.evaluate((element) => element === document.activeElement)).toBe(true);
			}
			expect(await zoom.isDisabled()).toBe(true);
			await page.keyboard.press("Enter");
			await page.waitForTimeout(650);
			expect(await zoom.isEnabled()).toBe(true);
			expect(await reset.evaluate((element) => element === document.activeElement)).toBe(true);
		}
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
