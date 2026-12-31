import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dir, "../..");

test("long shipment order identifiers leave readable width for the product name and slash", async () => {
	const directory = await mkdtemp(join(tmpdir(), "logx-card-title-detail-"));
	try {
		const entry = join(directory, "entry.tsx");
		await Bun.write(
			entry,
			`import React from ${JSON.stringify(resolve(root, "node_modules/react"))}; import {createRoot} from ${JSON.stringify(resolve(root, "node_modules/react-dom/client"))}; import {LogX} from ${JSON.stringify(resolve(root, "web/gotham/logx.tsx"))}; createRoot(document.getElementById("root")).render(<LogX/>);`,
		);
		const build = await Bun.build({
			entrypoints: [entry],
			target: "browser",
			format: "esm",
			plugins: [
				{
					name: "react-runtime",
					setup(builder) {
						builder.onResolve({ filter: /^react\/jsx(-dev)?-runtime$/ }, ({ path }) => ({ path: require.resolve(path) }));
					},
				},
			],
		});
		const script = await build.outputs.find((output) => output.path.endsWith(".js"))?.text();
		if (!script) throw new Error("LogX bundle has no script");
		const browser = await chromium.launch({ args: ["--disable-gpu"] });
		try {
			const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
			await page.route("http://logx.test/**", (route) => {
				const { pathname } = new URL(route.request().url());
				if (pathname === "/") {
					return route.fulfill({
						contentType: "text/html",
						body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark" style="margin:0"><div id="root" style="height:100vh;display:flex"></div></body></html>',
					});
				}
				const data = pathname.endsWith("/stores")
					? [{ __primaryKey: "1", city: "Lisbon" }]
					: pathname.endsWith("/products")
						? [
								{ __primaryKey: "p1", name: "Backpack", category: "Travel" },
								{ __primaryKey: "p2", name: "LongProductName".repeat(12), category: "Travel" },
							]
						: pathname.endsWith("/orders")
							? [
									{ __primaryKey: "9876543210".repeat(15), product_id: "p1", quantity: 2, ordered_at: "2099-01-01", status: "placed" },
									{ __primaryKey: "1001", product_id: "p2", quantity: 1, ordered_at: "2099-01-01", status: "placed" },
								]
							: [];
				return route.fulfill({ json: { data } });
			});
			await page.goto("http://logx.test/");
			for (const path of ["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/logx.css"]) {
				await page.addStyleTag({ content: await Bun.file(resolve(root, path)).text() });
			}
			await page.addScriptTag({ content: script, type: "module" });
			const cards = page.locator(".gx-lx-card");
			await cards.nth(1).waitFor();

			const longIdCard = cards.filter({ hasText: "Backpack" });
			const metrics = await longIdCard.evaluate((card) => {
				const title = card.querySelector<HTMLElement>(".gx-wb-card-title");
				const id = card.querySelector<HTMLElement>(".gx-wb-id");
				const slash = card.querySelector<HTMLElement>(".gx-wb-slash");
				const name = card.querySelector<HTMLElement>(".gx-wb-name");
				if (!title || !id || !slash || !name) throw new Error("Missing shipment card title elements");
				return {
					cardScroll: card.scrollWidth,
					cardClient: card.clientWidth,
					titleWidth: title.getBoundingClientRect().width,
					idWidth: id.getBoundingClientRect().width,
					slashClient: slash.clientWidth,
					slashScroll: slash.scrollWidth,
					nameWidth: name.getBoundingClientRect().width,
				};
			});
			expect(metrics.cardScroll).toBe(metrics.cardClient);
			expect(metrics.idWidth).toBeLessThanOrEqual(metrics.titleWidth * 0.46);
			expect(metrics.slashClient).toBe(metrics.slashScroll);
			expect(metrics.nameWidth).toBeGreaterThanOrEqual(40);

			const shortIdCard = cards.filter({ hasText: "#1001" });
			const shortIdTruncated = await shortIdCard.locator(".gx-wb-id").evaluate((element) => element.scrollWidth > element.clientWidth);
			expect(shortIdTruncated).toBe(false);
		} finally {
			await browser.close();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
