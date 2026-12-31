import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("dragging a shipment within its current stage leaves the board unsaved", async () => {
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
			if (["POST", "PUT"].includes(request.method())) writes++;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const column = page.locator('fieldset[aria-label="Ordered"]');
		const card = column.locator(".gx-lx-card");
		await card.waitFor();
		await page.evaluate(() => {
			(document.body as HTMLElement & { dragEvents?: string[] }).dragEvents = [];
			for (const type of ["dragstart", "drop", "dragend"]) document.addEventListener(type, () => (document.body as HTMLElement & { dragEvents: string[] }).dragEvents.push(type));
		});
		await card.dragTo(column.locator(".gx-wb-col-head"));
		expect(await page.evaluate(() => (document.body as HTMLElement & { dragEvents: string[] }).dragEvents)).toEqual(["dragstart", "drop", "dragend"]);
		expect(writes).toBe(0);
		expect(new URL(page.url()).searchParams.has("plan")).toBe(false);
		expect(await column.locator(".gx-wb-id").allTextContents()).toEqual(["#o"]);
		expect(await page.locator(".gx-dragging").count()).toBe(0);
		for (const width of [320, 1440]) {
			await page.setViewportSize({ width, height: 900 });
			const transfer = await page.evaluateHandle(() => new DataTransfer());
			await card.dispatchEvent("dragstart", { dataTransfer: transfer });
			await page.locator('fieldset[aria-label="Packed"]').dispatchEvent("dragover", { dataTransfer: transfer });
			expect(await card.evaluate((element) => element.classList.contains("gx-dragging"))).toBe(true);
			expect(await page.locator('fieldset[aria-label="Packed"]').evaluate((element) => element.classList.contains("gx-drop"))).toBe(true);
			await card.dispatchEvent("dragend", { dataTransfer: transfer });
			expect(await page.locator(".gx-dragging, .gx-drop").count()).toBe(0);
			await transfer.dispose();
		}
		expect(writes).toBe(0);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
});
