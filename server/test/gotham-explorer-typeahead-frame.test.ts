import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("keeps home typeahead visible and navigable in short viewports", async () => {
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
		for (const viewport of [{ width: 1161, height: 653 }, { width: 480, height: 180 }, { width: 320, height: 120 }]) {
			await page.setViewportSize(viewport);
			await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
			expect(await page.evaluate(async () => { await document.fonts.ready; return Promise.all([400, 600, 700].map(async (weight) => (await document.fonts.load(`${weight} 14px source-sans-pro`)).length)); })).toEqual([1, 1, 1]);
			await page.locator(".gx-oe-card").first().waitFor();
			const input = page.getByRole("textbox", { name: "Search objects", exact: true });
			await input.fill("pe");
			const list = page.getByRole("listbox", { name: "Search suggestions" });
			await list.waitFor();
			const measure = async () => {
				const bounds = await list.boundingBox();
				const field = await input.boundingBox();
				if (!bounds || !field) throw new Error("Missing typeahead geometry");
				expect(bounds.y).toBeGreaterThanOrEqual(0);
				expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
				expect(bounds.y + bounds.height <= field.y || bounds.y >= field.y + field.height).toBe(true);
				const active = list.getByRole("option", { selected: true });
				const option = await active.boundingBox();
				if (!option) throw new Error("Missing active suggestion");
				expect(option.y).toBeGreaterThanOrEqual(bounds.y);
				expect(option.y + option.height).toBeLessThanOrEqual(bounds.y + bounds.height);
			};
			await measure();
			if (viewport.height === 180) {
				await page.setViewportSize({ width: viewport.width, height: 300 });
				await page.waitForFunction(() => {
					const list = document.querySelector(".gx-oe-suggest")?.getBoundingClientRect();
					const input = document.querySelector<HTMLInputElement>('input[aria-label="Search objects"]')?.getBoundingClientRect();
					return !!list && !!input && list.top >= input.bottom;
				});
				await page.setViewportSize(viewport);
				await page.waitForFunction(() => {
					const list = document.querySelector(".gx-oe-suggest")?.getBoundingClientRect();
					const input = document.querySelector<HTMLInputElement>('input[aria-label="Search objects"]')?.getBoundingClientRect();
					return !!list && !!input && list.bottom <= input.top;
				});
				await measure();
			}
			if (viewport.height === 120) {
				await page.locator(".gx-oe").evaluate((node) => { node.scrollTop += 64; });
				await page.waitForFunction(() => {
					const list = document.querySelector(".gx-oe-suggest")?.getBoundingClientRect();
					const field = document.querySelector('input[aria-label="Search objects"]')?.getBoundingClientRect();
					return !!list && !!field && list.top >= field.bottom;
				}, undefined, { timeout: 2000 });
				await measure();
			}
			await input.press("ArrowDown");
			await measure();
			await input.press("Enter");
			await page.locator(".gx-table tbody tr").first().waitFor();
		}

	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
