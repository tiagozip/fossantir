import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Gaia Search for footer retains compact equal action buttons", async () => {
	const css = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/gaia-query.css"].map((path) => Bun.file(join(root, path)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 328, height: 160 } });
		await page.setContent(`<!doctype html><html class="bp6-dark"><head><style>${css.join("\n")}</style></head><body class="bp6-dark"><div class="gx-geo-search"><div class="gx-geo-search-actions"><button class="bp6-button">Cancel</button><button class="bp6-button bp6-intent-primary">Search</button></div></div></body></html>`);
		const buttons = page.locator(".gx-geo-search-actions button");
		expect(await buttons.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height))).toEqual([28, 28]);
		for (const width of [240, 328]) {
			await page.setViewportSize({ width, height: 160 });
			const layout = await buttons.evaluateAll((nodes) => {
				const [cancel, search] = nodes.map((node) => node.getBoundingClientRect());
				return { equal: cancel.width === search.width, gap: search.left - cancel.right, fits: search.right <= innerWidth };
			});
			expect(layout).toEqual({ equal: true, gap: 8, fits: true });
		}
	} finally {
		await browser.close();
	}
});
