import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("clicking the active store row in the aside clears the store filter", async () => {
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
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		await page.locator(".gx-lx-store-row").waitFor();
		const row = page.locator(".gx-lx-store-row");
		expect(await row.getAttribute("aria-pressed")).toBe("false");
		await row.click();
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator(".gx-lx-map").count()).toBe(1);
		await row.click();
		expect(await row.getAttribute("aria-pressed")).toBe("false");
		expect(await page.locator(".gx-wb-drop").first().innerText()).toBe("All stores");
		expect(await page.locator(".gx-lx-map").count()).toBe(1);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
