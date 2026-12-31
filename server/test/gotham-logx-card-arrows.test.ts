import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("arrow keys move focus between shipment cards and columns", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-arrows-"));
	const resource: { browser?: Browser } = {};
	try {
		const browser = await chromium.launch();
		resource.browser = browser;
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		const page = await browser.newPage();
		const statuses: Record<string, string> = { "1": "placed", "2": "placed", "3": "placed", "4": "shipped" };
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s1", city: "Lisbon" }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category: "Travel" }] : path.endsWith("/orders") ? Object.entries(statuses).map(([id, status]) => ({ __primaryKey: id, product_id: "p", store_id: "s1", quantity: 1, ordered_at: "2026-01-01", status })) : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		const cards = page.locator(".gx-lx-card");
		await cards.first().waitFor();
		const columns = await page.locator(".gx-wb-col").evaluateAll((nodes) => nodes.map((node) => ({ stage: node.getAttribute("aria-label"), ids: Array.from(node.querySelectorAll(".gx-lx-card .gx-wb-id")).map((id) => id.textContent) })));
		const populated = columns.filter((column) => column.ids.length);
		expect(populated.length).toBeGreaterThanOrEqual(2);
		const firstColumn = populated[0];
		expect(firstColumn.ids.length).toBeGreaterThanOrEqual(2);
		const active = () => page.evaluate(() => document.activeElement?.querySelector(".gx-wb-id")?.textContent ?? "");
		await page.locator(`fieldset[aria-label="${firstColumn.stage}"] .gx-lx-card`).first().focus();
		expect(await active()).toBe(firstColumn.ids[0]);
		for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
			for (const key of ["ArrowDown", "ArrowRight", "End"]) {
				const accepted = await page.locator(`fieldset[aria-label="${firstColumn.stage}"] .gx-lx-card`).first().evaluate((element, init) => element.dispatchEvent(new KeyboardEvent("keydown", { key: init.key, bubbles: true, cancelable: true, ...init.options })), { options, key });
				expect(accepted).toBe(true);
				expect(await active()).toBe(firstColumn.ids[0]);
			}
		}
		await page.keyboard.press("ArrowDown");
		expect(await active()).toBe(firstColumn.ids[1]);
		await page.keyboard.press("ArrowDown");
		expect(await active()).toBe(firstColumn.ids[firstColumn.ids.length - 1] === firstColumn.ids[1] ? firstColumn.ids[1] : firstColumn.ids[2]);
		await page.keyboard.press("Home");
		expect(await active()).toBe(firstColumn.ids[0]);
		await page.keyboard.press("ArrowUp");
		expect(await active()).toBe(firstColumn.ids[0]);
		await page.keyboard.press("ArrowRight");
		expect(populated[1].ids).toContain(await active());
		await page.keyboard.press("ArrowLeft");
		expect(await active()).toBe(firstColumn.ids[0]);
		await page.keyboard.press("ArrowLeft");
		expect(await active()).toBe(firstColumn.ids[0]);
		await page.keyboard.press("End");
		expect(await active()).toBe(firstColumn.ids[firstColumn.ids.length - 1]);
		expect(await page.locator('[aria-pressed="true"].gx-lx-card').count()).toBe(0);
	} finally {
		await resource.browser?.close();
		await rm(directory, { recursive: true, force: true });
	}
}, 240_000);
