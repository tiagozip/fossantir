import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("keeps numeric range filters reachable in short viewports", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${root}/server/test/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const fonts = [[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"], [600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"], [700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"]] as const;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2)}`).join("");
	const type = { apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, age: { dataType: { type: "integer" } } } };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		const font = fonts.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example", age: 31 }, { __apiName: "people", __primaryKey: "two", name: "Second", age: 62 }], totalCount: "2" });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const viewport of [{ width: 1161, height: 653 }, { width: 320, height: 160 }, { width: 480, height: 120 }]) {
			await page.setViewportSize(viewport);
			await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
			expect(await page.evaluate(async () => {
				await document.fonts.ready;
				return Promise.all([400, 600, 700].map(async (weight) => (await document.fonts.load(`${weight} 14px source-sans-pro`)).length));
			})).toEqual([1, 1, 1]);
			const rows = page.locator(".gx-table tbody tr");
			await rows.first().waitFor();
			await page.getByRole("tab", { name: "Charts", exact: true }).click();
			await page.locator(".gx-property-filters > summary").click();
			const trigger = page.getByRole("region", { name: "Age chart" }).getByRole("button", { name: "Filter Age by range" });
			await trigger.click();
			const range = page.locator(".gx-xp-range");
			await range.waitFor();
			await range.evaluate(async (node) => {
				await Promise.allSettled(node.closest(".bp6-popover")?.getAnimations().map((animation) => animation.finished) ?? []);
				await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			});
			const bounds = await range.boundingBox();
			if (!bounds) throw new Error("Missing range popover");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
			if (viewport.width === 1161) {
				const anchor = await trigger.boundingBox();
				if (!anchor) throw new Error("Missing range trigger");
				expect(bounds.width).toBe(180);
				expect(bounds.y).toBeGreaterThanOrEqual(anchor.y + anchor.height);
			}
			const min = range.getByRole("spinbutton", { name: "Age min value" });
			const apply = range.getByRole("button", { name: "Apply filter", exact: true });
			await min.fill("40");
			for (const control of [min, range.getByRole("spinbutton", { name: "Age max value" }), apply]) {
				await control.focus();
				await control.scrollIntoViewIfNeeded();
				const box = await control.boundingBox();
				if (!box) throw new Error("Missing range control");
				expect(box.height).toBeGreaterThanOrEqual(20);
				expect(box.y).toBeGreaterThanOrEqual(bounds.y);
				expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height);
			}
			await apply.press("Enter");
			await range.waitFor({ state: "hidden" });
			await page.getByRole("tab", { name: "Results", exact: true }).click();
			expect(await rows.count()).toBe(1);
			expect(await rows.textContent()).toContain("Second");
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
