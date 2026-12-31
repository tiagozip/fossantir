import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("keeps the home search scope menu inside a short viewport", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const fonts = [[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"], [600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"], [700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"]] as const;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2)}`).join("");
	const type = { apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		const font = fonts.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const viewport of [{ width: 1161, height: 653 }, { width: 480, height: 120 }, { width: 480, height: 140 }, { width: 480, height: 159 }, { width: 480, height: 160 }, { width: 320, height: 180 }]) {
			await page.setViewportSize(viewport);
			await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
			expect(await page.evaluate(async () => {
				await document.fonts.ready;
				return Promise.all([400, 600, 700].map(async (weight) => (await document.fonts.load(`${weight} 14px source-sans-pro`)).length));
			})).toEqual([1, 1, 1]);
			await page.locator(".gx-oe-card").first().waitFor();
			await page.getByRole("button", { name: "Search scope", exact: true }).click();
			const menu = page.locator(".gx-oe-scope-menu");
			await menu.waitFor();
			await menu.evaluate(async (node) => {
				await Promise.allSettled(node.closest(".bp6-popover")?.getAnimations().map((animation) => animation.finished) ?? []);
			});
			const bounds = await menu.boundingBox();
			if (!bounds) throw new Error("Missing scope menu");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
			const input = await page.getByRole("textbox", { name: "Search objects", exact: true }).boundingBox();
			if (!input) throw new Error("Missing search input");
			expect(bounds.y + bounds.height <= input.y || bounds.y >= input.y + input.height).toBe(true);
			const options = menu.getByRole("menuitem");
			const last = options.last();
			await options.first().focus();
			for (let index = 1; index < await options.count(); index++) await page.keyboard.press("Tab");
			expect(await last.evaluate((node) => node === document.activeElement)).toBe(true);
			const item = await last.boundingBox();
			if (!item) throw new Error("Missing final scope");
			expect(item.y).toBeGreaterThanOrEqual(bounds.y);
			expect(item.y + item.height).toBeLessThanOrEqual(bounds.y + bounds.height);
			if (viewport.width === 1161) {
				const trigger = await page.getByRole("button", { name: "Search scope", exact: true }).boundingBox();
				if (!trigger) throw new Error("Missing scope trigger");
				expect(bounds.y).toBeGreaterThanOrEqual(trigger.y + trigger.height);
			}
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
