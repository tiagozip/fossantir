import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

test.each(["stage", "cardPriority", "moveTo"])("Escape prevents a closing %s menu action", async (scenario) => {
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
		await page.getByRole("button", { name: /Permit review/ }).click();
		const trigger = scenario === "stage" ? page.getByRole("button", { name: "Intake options", exact: true }) : scenario === "cardPriority" ? page.locator(".gx-wb-pick").filter({ hasText: "Priority:" }) : page.locator(".gx-wb-moveto-btn");
		await trigger.click();
		const item = page.getByRole("menuitem", { name: scenario === "stage" ? "Archive all 1 cards" : scenario === "cardPriority" ? "Priority 2" : "Triage", exact: true });
		await item.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.clock.runFor(400);
		const card = page.locator('[data-card-id="case-1"]');
		expect(await card.count()).toBe(1);
		expect(await card.evaluate((node) => node.closest(".gx-wb-col")?.textContent)).toContain("Intake");
		expect(await page.locator(".gx-wb-pick").filter({ hasText: "Priority:" }).textContent()).toContain("Priority 1");
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
