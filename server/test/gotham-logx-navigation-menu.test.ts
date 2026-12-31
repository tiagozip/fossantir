import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("board navigation dismisses commands belonging to the previous board", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-navigation-menu-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage();
		page.setDefaultTimeout(15_000);
		let writes = 0;
		await page.route("http://logx.test/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (["POST", "PUT"].includes(request.method())) writes++;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			if (path === "/gotham/api/v1/shipments/board-b") return route.fulfill({ json: { id: "board-b", title: "Board B", stages: { o: { stage: "Delivered" } } } });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city: "Lisbon" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack" }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", quantity: 1, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		const ordered = page.locator('fieldset[aria-label="Ordered"] .gx-lx-card');
		await ordered.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Move to" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Move to"), undefined, { timeout: 15_000 });
		await page.evaluate(() => { history.pushState({}, "", "?plan=board-b"); dispatchEvent(new PopStateEvent("popstate")); });
		const delivered = page.locator('fieldset[aria-label="Delivered"] .gx-lx-card');
		await delivered.waitFor();
		expect(await page.getByRole("menuitem", { name: "Move to" }).count()).toBe(0);
		expect(await delivered.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(writes).toBe(0);
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: "Move to" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Move to"), undefined, { timeout: 15_000 });
		await page.goBack();
		await ordered.waitFor();
		expect(await page.getByRole("menuitem", { name: "Move to" }).count()).toBe(0);
		expect(await ordered.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(writes).toBe(0);
		const transfer = await page.evaluateHandle(() => new DataTransfer());
		await ordered.dispatchEvent("dragstart", { dataTransfer: transfer });
		await page.locator('fieldset[aria-label="Packed"]').dispatchEvent("dragover", { dataTransfer: transfer });
		expect(await page.locator(".gx-dragging, .gx-drop").count()).toBe(2);
		await page.goForward();
		await delivered.waitFor();
		expect(await page.locator(".gx-dragging, .gx-drop").count()).toBe(0);
		await page.locator('fieldset[aria-label="Packed"]').dispatchEvent("drop", { dataTransfer: transfer });
		expect(await delivered.count()).toBe(1);
		expect(writes).toBe(0);
		await transfer.dispose();
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 120_000);
