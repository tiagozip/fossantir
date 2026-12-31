import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("a context menu move is blocked while a linked board has not loaded", async () => {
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
		let writes = 0;
		await page.route("http://logx.test/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			if (["POST", "PUT"].includes(request.method())) {
				writes++;
				return route.fulfill({ json: { id: "board-1", title: "LogX board", stages: {}, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } });
			}
			if (path.includes("/shipments/")) return new Promise(() => undefined);
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon", lon: -9.1, lat: 38.7 }, { __primaryKey: "t", city: "Porto", lon: -8.6, lat: 41.1 }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }, { __primaryKey: "q", name: "Kettle", category: "Home" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/?plan=other-board");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const card = page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').first();
		await card.waitFor();
		await card.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Move to" }).hover();
		await page.getByRole("menuitem", { name: "Packed" }).click();
		expect(await page.locator('fieldset[aria-label="Ordered"] .gx-lx-card').count()).toBe(1);
		expect(await page.locator('fieldset[aria-label="Packed"] .gx-lx-card').count()).toBe(0);
		expect(await page.locator(".gx-lx-saved").innerText()).toBe("Open the linked board before saving changes");
		expect(writes).toBe(0);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
