import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

test.each(["sort", "group", "priority"])("Escape prevents a closing %s menu from changing its selection", async (kind) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/boards/board") return Response.json({ id: "board", name: "Case review", cards: [{ id: "case-1", type: "case", pk: "1", title: "Permit review", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=board`);
		const initial = kind === "sort" ? "Time created" : "Priority";
		const next = kind === "sort" ? "Title" : kind === "group" ? "Assignee" : "Priority 2";
		const trigger = kind === "priority" ? page.locator(".gx-wb-btn.gx-bordered").filter({ hasText: "Priority" }) : page.locator(".gx-wb-drop").getByText(initial, { exact: true });
		await trigger.click();
		const item = page.getByRole("menuitem", { name: next, exact: true });
		await item.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.runFor(400);
		expect((await trigger.textContent())?.trim()).toBe(initial);
		await item.waitFor({ state: "visible" });
		await item.click();
		expect(await (kind === "priority" ? trigger : page.locator(".gx-wb-drop").getByText(next, { exact: true })).textContent()).toContain(next);
		if (kind === "priority") {
			await item.focus();
			await page.keyboard.down("Space");
			await page.keyboard.press("Escape");
			await page.clock.runFor(400);
			await page.keyboard.press("Tab");
			expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(true);
			await page.keyboard.down("Space");
			expect(await item.isVisible()).toBe(false);
			await page.keyboard.up("Space");
			await page.clock.runFor(400);
			expect(await item.isVisible()).toBe(false);
			expect((await trigger.textContent())?.trim()).toBe(initial);
			await trigger.click();
			await item.focus();
			await page.keyboard.down("Space");
			await page.keyboard.press("Escape");
			await page.clock.runFor(400);
			await trigger.click();
			await item.focus();
			await page.keyboard.down("Space");
			expect((await trigger.textContent())?.trim()).toBe(next);
			await page.keyboard.press("Escape");
			await page.clock.runFor(400);
			await page.keyboard.up("Space");
			await page.clock.runFor(400);
			expect(await item.isVisible()).toBe(false);
		}
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
