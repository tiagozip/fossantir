import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides object results remain inside compact viewport and retain reachable last option", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))!.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + await Bun.file(`${root}/web/gotham/slides.css`).text();
	const deck = { id: "frame-deck", title: "Regional briefing", slides: [{ id: "slide-1", kind: "text", title: "Overview", body: "Summary" }] };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "Airport", displayName: "Airport", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }] });
		if (path.endsWith("/objects/Airport")) return Response.json({ data: Array.from({ length: 12 }, (_, i) => ({ __apiName: "Airport", __primaryKey: `${i}`, name: `Regional airport ${i + 1}` })) });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/frame-deck") return Response.json(deck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.setViewportSize({ width: 160, height: 96 });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=frame-deck`);
		for (const [trigger, menu] of [["Decks", ".gx-sl-decks-menu"], ["Export", ".gx-sl-export-menu"]]) {
			await page.getByRole("button", { name: trigger, exact: true }).click();
			await page.locator(menu).waitFor();
			await page.waitForFunction((selector) => {
				const node = document.querySelector(selector);
				return node && !node.closest(".bp6-popover-enter, .bp6-popover-enter-active, .bp6-popover-appear, .bp6-popover-appear-active");
			}, menu);
			expect(await page.locator(menu).evaluate((node) => {
				const bounds = node.getBoundingClientRect();
				return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
			})).toBe(true);
			await page.getByRole("button", { name: trigger, exact: true }).click();
			await page.locator(menu).waitFor({ state: "detached" });
		}
		await page.locator(".gx-sl-section").first().click({ button: "right" });
		const context = page.locator(".gx-sl-context-menu .bp6-menu");
		await context.waitFor();
		await page.waitForFunction(() => {
			const node = document.querySelector(".gx-sl-context-menu .bp6-menu");
			return node && !node.closest(".bp6-popover-enter, .bp6-popover-enter-active, .bp6-popover-appear, .bp6-popover-appear-active");
		});
		expect(await context.evaluate((node) => {
			const bounds = node.getBoundingClientRect();
			return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
		})).toBe(true);
		await page.keyboard.press("Escape");
		await context.waitFor({ state: "detached" });
		for (const [width, height] of [[200, 120], [320, 240], [1157, 676]]) {
			await page.setViewportSize({ width, height });
			await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=frame-deck`);
			await page.getByRole("button", { name: "Add object slide", exact: true }).waitFor();
			await page.getByRole("button", { name: "Add object slide", exact: true }).click();
			const search = page.getByRole("combobox", { name: "Search objects" });
			await search.waitFor();
			await page.waitForFunction(() => {
				const node = document.querySelector(".gx-sl-picker .gx-object-search");
				return node && !node.closest(".bp6-popover-enter, .bp6-popover-enter-active, .bp6-popover-appear, .bp6-popover-appear-active");
			});
			expect(await search.evaluate((input) => {
				const bounds = input.getBoundingClientRect();
				return bounds.left >= 0 && bounds.right <= innerWidth;
			})).toBe(true);
			await search.fill("Regional");
			const menu = page.getByRole("listbox").and(page.locator(".gx-sl-search-menu"));
			const last = menu.getByRole("option", { name: /Regional airport 12/ });
			await last.waitFor();
			await page.waitForFunction(() => Boolean(document.querySelector<HTMLElement>('.gx-sl-search-menu[role="listbox"]')?.style.maxHeight));
			const bounds = await menu.boundingBox();
			if (!bounds) throw new Error("missing results menu bounds");
			expect(bounds.x).toBeGreaterThanOrEqual(0);
			expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
			if (width === 1157) expect(bounds.width).toBe(320);
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
			await last.focus();
			expect(await last.evaluate((node) => {
				const bounds = node.getBoundingClientRect();
				return document.activeElement === node && bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight;
			})).toBe(true);
		}
		expect(errors).toEqual([]);
	} finally {
		await browser?.close();
		server.stop(true);
	}
});
