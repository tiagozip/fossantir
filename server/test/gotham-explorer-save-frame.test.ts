import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("keeps failed Save popover inside a short viewport", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const fonts = [[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"], [600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"], [700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"]] as const;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2)}`).join("");
	const title = "VeryLongObjectTypeName".repeat(14);
	const type = { apiName: "people", displayName: title, pluralDisplayName: title, primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		const font = fonts.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1" });
		if (path === "/gotham/api/v1/explorations" && request.method === "POST") return new Response("Unavailable", { status: 503 });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
		expect(await page.evaluate(async () => {
			await document.fonts.ready;
			return Promise.all([400, 600, 700].map(async (weight) => (await document.fonts.load(`${weight} 14px source-sans-pro`)).length));
		})).toEqual([1, 1, 1]);
		await page.locator(".gx-table tbody tr").first().waitFor();
		for (const width of [720, 480]) {
			await page.setViewportSize({ width, height: 180 });
			const toolbar = page.locator(".gx-explorer .gx-toolbar");
			const save = page.getByRole("button", { name: "Save as", exact: true });
			await save.scrollIntoViewIfNeeded();
			const toolbarBounds = await toolbar.boundingBox();
			const saveBounds = await save.boundingBox();
			if (!toolbarBounds || !saveBounds) throw new Error("Missing scrolled toolbar action");
			expect(saveBounds.x).toBeGreaterThanOrEqual(toolbarBounds.x);
			expect(saveBounds.x + saveBounds.width).toBeLessThanOrEqual(toolbarBounds.x + toolbarBounds.width);
			await save.click();
			expect(await page.getByRole("textbox", { name: "Exploration name" }).isVisible()).toBe(true);
			await page.getByRole("textbox", { name: "Exploration name" }).fill("Test exploration");
			await page.getByRole("button", { name: "Save exploration", exact: true }).click();
			await page.getByRole("alert").filter({ hasText: "Could not save" }).waitFor();
			const popover = page.locator(".gx-xp-save");
			await popover.evaluate(async (node) => {
				await Promise.allSettled(node.closest(".bp6-popover")?.getAnimations().map((animation) => animation.finished) ?? []);
				await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
			});
			const menuBounds = await popover.boundingBox();
			if (!menuBounds) throw new Error(`Missing Save as popover at ${width}px`);
			expect(menuBounds.x).toBeGreaterThanOrEqual(0);
			expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(width);
			expect(menuBounds.y).toBeGreaterThanOrEqual(0);
			expect(menuBounds.y + menuBounds.height).toBeLessThanOrEqual(180);
			const alert = page.getByRole("alert").filter({ hasText: "Could not save" });
			await alert.scrollIntoViewIfNeeded();
			const alertBounds = await alert.boundingBox();
			if (!alertBounds) throw new Error("Missing visible save error");
			expect(alertBounds.y).toBeGreaterThanOrEqual(menuBounds.y);
			expect(alertBounds.y + alertBounds.height).toBeLessThanOrEqual(menuBounds.y + menuBounds.height);
			expect(await popover.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
			const input = page.getByRole("textbox", { name: "Exploration name" });
			await input.focus();
			expect(await input.inputValue()).toBe("Test exploration");
			for (const control of [input, page.getByRole("button", { name: "Save exploration", exact: true }), page.getByRole("button", { name: "Save as list", exact: true })]) {
				await control.focus();
				await control.scrollIntoViewIfNeeded();
				const bounds = await control.boundingBox();
				if (!bounds) throw new Error("Missing Save popup control");
				expect(bounds.height).toBeGreaterThanOrEqual(20);
				expect(bounds.y).toBeGreaterThanOrEqual(menuBounds.y);
				expect(bounds.y + bounds.height).toBeLessThanOrEqual(menuBounds.y + menuBounds.height);
			}
			await page.keyboard.press("Escape");
			await popover.waitFor({ state: "hidden" });
			await toolbar.evaluate((bar) => bar.scrollTo({ left: 0 }));
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
