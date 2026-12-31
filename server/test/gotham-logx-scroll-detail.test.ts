import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("backward tabbing keeps focused shipment cards and stock rows below sticky headers", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-stock-detail-"));
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(entry, `import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`);
		const build = await Bun.build({ entrypoints: [entry], target: "browser", format: "esm", plugins: [{ name: "react-runtime", setup(builder) { builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) })); } }] });
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("LogX bundle has no script");
		const browser = await chromium.launch();
		try {
			const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
			await page.route("http://logx.test/**", (route) => {
				const { pathname } = new URL(route.request().url());
				if (pathname === "/") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root" style="height:100vh"></div></body></html>' });
				const data = pathname.endsWith("/stores") ? [{ __primaryKey: "1", city: "Harbor" }] : pathname.endsWith("/products") ? Array.from({ length: 30 }, (_, index) => ({ __primaryKey: `${index + 1}`, name: `Product ${index + 1}`, category: "Hardware" })) : pathname.endsWith("/orders") ? Array.from({ length: 40 }, (_, index) => ({ __primaryKey: `${1000 + index}`, product_id: "1", quantity: 1, ordered_at: "2099-01-01", status: "placed" })) : [];
				return route.fulfill({ json: { data } });
			});
			await page.goto("http://logx.test/");
			for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
			await page.addScriptTag({ content: script, type: "module" });
			await page.setViewportSize({ width: 1440, height: 900 });
			const cards = page.locator(".gx-lx-card");
			await cards.nth(20).focus();
			for (let index = 0; index < 5; index++) await page.keyboard.press("Shift+Tab");
			const focusedCard = cards.nth(15);
			expect(await focusedCard.evaluate((card) => card.matches(":focus-visible"))).toBe(true);
			const cardTop = await focusedCard.evaluate((card) => card.getBoundingClientRect().top);
			const groupBottom = await page.locator(".gx-lx-group-head").evaluate((heading) => heading.getBoundingClientRect().bottom);
			expect(cardTop).toBeGreaterThanOrEqual(groupBottom);
			await page.getByRole("button", { name: "Stock levels", exact: true }).click();
			const rows = page.locator(".gx-lx-table tbody tr");
			for (const width of [1280, 320]) {
				await page.setViewportSize({ width, height: 720 });
				await rows.nth(11).focus();
				await rows.nth(10).evaluate((row) => {
					const table = row.closest(".gx-lx-table");
					if (!table) throw new Error("No Stock scroll container");
					table.scrollTop += row.getBoundingClientRect().top - table.getBoundingClientRect().top;
				});
				await page.keyboard.press("Shift+Tab");
				expect(await rows.nth(10).evaluate((row) => row.matches(":focus-visible"))).toBe(true);
				const rowTop = await rows.nth(10).evaluate((row) => row.getBoundingClientRect().top);
				const headerBottom = await page.locator(".gx-lx-table th").first().evaluate((header) => header.getBoundingClientRect().bottom);
				expect(rowTop).toBeGreaterThanOrEqual(headerBottom);
			}
		} finally {
			await browser.close();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
