import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("Stock levels view distinguishes empty catalogs from filtered stock lines", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-stock-empty-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
		let products: { __primaryKey: string; name: string; sku: string; category?: string | null }[] = [{ __primaryKey: "p", name: "Cable", sku: "CAB-1" }];
		let storeId = "1";
		let productId = "p";
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: storeId, city: "Harbor", lat: 40, lon: 0 }] : path.endsWith("/products") ? products : path.endsWith("/orders") ? [{ __primaryKey: "1", product_id: productId, ordered_at: "2026-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		const mount = async () => {
			await page.goto("http://logx.test/");
			await page.addScriptTag({ content: script, type: "module" });
			for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
			await page.getByRole("button", { name: "Stock levels", exact: true }).click();
		};
		await mount();
		expect(await page.locator(".gx-lx-table tbody tr").count()).toBe(1);
		expect(await page.locator(".gx-lx-table tbody tr td").nth(2).textContent()).toBe("Unknown");
		await page.getByRole("button", { name: "All categories", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "No categories available" }).count()).toBe(1);
		expect(await page.getByRole("menuitemradio", { name: "undefined" }).count()).toBe(0);
		await page.keyboard.press("Escape");
		const search = page.getByRole("textbox", { name: "Search shipments" });
		await search.fill("not-a-product");
		await page.getByRole("heading", { name: "No stock lines match", exact: true }).waitFor();
		expect(await page.getByText("Change or clear your filters to see stock lines.", { exact: true }).count()).toBe(1);
		expect(await page.getByRole("heading", { name: "No stock lines", exact: true }).count()).toBe(0);
		await page.getByRole("button", { name: "Clear filters" }).press("Enter");
		expect(await page.locator(".gx-lx-table tbody tr").count()).toBe(1);
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);

		products = [
			{ __primaryKey: "p", name: "Cable", sku: "CAB-1", category: "Hardware" },
			{ __primaryKey: "q", name: "Bolt", sku: "B-1", category: null },
			{ __primaryKey: "r", name: "Nut", sku: "N-1", category: "" },
		];
		await mount();
		await page.getByRole("button", { name: "All categories", exact: true }).click();
		expect(await page.getByRole("menuitemradio").count()).toBe(2);
		await page.getByRole("menuitemradio", { name: "Hardware", exact: true }).click();
		expect(await page.locator(".gx-lx-table tbody tr").count()).toBe(1);
		expect(await page.locator(".gx-lx-table tbody tr").first().textContent()).toContain("Cable");

		expect(await page.getByRole("status").count()).toBe(0);
		let failSave = true;
		await page.route("http://logx.test/gotham/api/v1/shipments**", async (route) => {
			if (route.request().method() !== "POST") return route.fulfill({ json: [] });
			if (failSave) {
				failSave = false;
				return route.fulfill({ status: 503, json: { error: "offline" } });
			}
			return route.fulfill({ json: { id: "plan-1", title: "LogX board", updatedAt: "2026-01-01T12:00:00.000Z", stages: { "1": { stage: "Packed" } } } });
		});
		await page.getByRole("button", { name: "Board view", exact: true }).click();
		await page.locator(".gx-lx-card").first().click();
		await page.getByRole("button", { name: "Packed", exact: true }).click();
		const status = page.locator("output.gx-lx-saved");
		await status.waitFor();
		expect(await status.textContent()).toBe("Could not save");
		expect(await page.getByRole("status").filter({ hasText: "Could not save" }).count()).toBe(1);
		await page.getByRole("button", { name: "In transit", exact: true }).click();
		await page.getByRole("status").filter({ hasText: /^Saved / }).waitFor();
		expect(await status.textContent()).toMatch(/^Saved /);

		await page.route("https://server.arcgisonline.com/**", (route) => route.abort());
		for (const key of ["Enter", "Space"]) {
			await page.getByRole("button", { name: "Stock levels", exact: true }).click();
			const stockRow = page.locator(".gx-lx-table tbody tr").first();
			await stockRow.focus();
			await page.keyboard.press(key);
			await page.getByRole("button", { name: "Map view", exact: true }).waitFor();
			expect(await page.getByRole("button", { name: "Map view", exact: true }).evaluate((element) => element === document.activeElement)).toBe(true);
		}

		storeId = "3";
		productId = "36";
		products = [{ __primaryKey: "36", name: "Low cable", sku: "LOW", category: "Hardware" }];
		await mount();
		await page.getByRole("button", { name: "Board view", exact: true }).click();
		await page.getByRole("button", { name: "Low stock", exact: true }).click();
		const lowCard = page.locator(".gx-lx-card").first();
		await lowCard.click();
		await page.getByRole("button", { name: "Delivered", exact: true }).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("heading", { name: "No shipments match", exact: true }).waitFor();
		expect(await page.getByRole("textbox", { name: "Search shipments" }).evaluate((element) => element === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: "Clear filters" }).click();

		products = [];
		await mount();
		await page.getByRole("heading", { name: "No stock lines", exact: true }).waitFor();
		expect(await page.getByRole("heading", { name: "No stock lines match", exact: true }).count()).toBe(0);
		expect(await page.getByText("Change or clear your filters to see stock lines.", { exact: true }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Clear filters" }).count()).toBe(0);
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
