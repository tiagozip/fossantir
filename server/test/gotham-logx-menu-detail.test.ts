import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("long filter option labels ellipsize without losing their accessible names", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-menu-detail-"));
	const browser = await chromium.launch();
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		expect(build.success).toBe(true);
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		expect(script).toBeDefined();
		const city = "Warehouse".repeat(40);
		const category = "Equipment".repeat(40);
		const page = await browser.newPage();
		await page.route("http://logx.test/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const data = path.endsWith("/stores") ? [{ __primaryKey: "s", city }] : path.endsWith("/products") ? [{ __primaryKey: "p", name: "Backpack", category }] : path.endsWith("/orders") ? [{ __primaryKey: "o", product_id: "p", ordered_at: "2099-01-01", status: "placed" }] : [];
			return route.fulfill({ json: { data } });
		});
		await page.goto("http://logx.test/");
		await page.addScriptTag({ content: script, type: "module" });
		await page.locator(".gx-lx-card").first().waitFor();
		for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
			await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
		}
		for (const width of [1280, 320]) {
			await page.setViewportSize({ width, height: 700 });
			for (const [index, label] of [[0, `${city} #s`], [1, category]] as const) {
				await page.locator(".gx-wb-drop").nth(index).click();
				const choice = page.getByRole("menuitemradio", { name: label, exact: true });
				await choice.waitFor();
				const text = choice.locator(".bp6-fill");
				const metrics = await text.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth, overflow: getComputedStyle(element).textOverflow }));
				expect(metrics.scroll).toBeGreaterThan(metrics.client);
				expect(metrics.overflow).toBe("ellipsis");
				const menu = page.locator(".gx-lx-filter-menu");
				expect(await menu.evaluate((element) => element.scrollWidth)).toBe(await menu.evaluate((element) => element.clientWidth));
				expect(await choice.count()).toBe(1);
				await choice.click();
				await menu.waitFor({ state: "hidden" });
				const trigger = page.locator(".gx-wb-drop").nth(index);
				expect(await trigger.innerText()).toContain(index === 0 ? city : category);
				expect(await trigger.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
				const bounds = await trigger.boundingBox();
				if (!bounds) throw new Error("Selected filter trigger is not visible");
				expect(bounds.x).toBeGreaterThanOrEqual(0);
				expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
				await page.getByRole("button", { name: "Clear filters", exact: true }).click();
			}
		}
	} finally {
		await browser.close();
		await rm(directory, { recursive: true, force: true });
	}
});
