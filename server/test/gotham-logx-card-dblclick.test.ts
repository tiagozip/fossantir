import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("shipment cards offer workspace actions on editable boards but not read-only boards", async () => {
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
			const data = path.endsWith("/stores") ? [{ __primaryKey: "3", city: "Lisbon", lon: -9.1, lat: 38.7 }] : path.endsWith("/products") ? [{ __primaryKey: "36", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? [{ __apiName: "orders", __primaryKey: "o", product_id: "36", quantity: 1, ordered_at: "2026-01-01", status: "placed" }, { __apiName: "orders", __primaryKey: "other#1", product_id: "36", quantity: 2, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const cards = page.locator(".gx-lx-card");
		await cards.filter({ has: page.getByText("#other#1", { exact: true }) }).dblclick();
		expect(new URL(page.url()).pathname).toBe("/workspace/dossier");
		expect(new URL(page.url()).searchParams.get("object")).toBe("orders/other#1");
		await page.goto("http://logx.test/");
		await page.locator("#root").evaluate((element) => element.setAttribute("data-public-token", "snapshot"));
		await page.addScriptTag({ content: script, type: "module" });
		const shipment = cards.first();
		await shipment.click();
		expect(await page.getByRole("button", { name: "Packed", exact: true }).isDisabled()).toBe(true);
		await shipment.click({ button: "right" });
		expect(await page.getByRole("menuitem").count()).toBe(0);
		await shipment.focus();
		await page.keyboard.press("Shift+F10");
		expect(await page.getByRole("menuitem").count()).toBe(0);
		await shipment.dblclick();
		expect(new URL(page.url()).pathname).toBe("/");
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
