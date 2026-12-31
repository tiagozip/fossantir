import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["stage", "moveCard", "cardPriority", "moveTo"])("Workbench %s card menu preserves composing Escape", async (scenario) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/board") return Response.json({ id: "board", name: "Case review", cards: [{ id: "case-1", type: "case", pk: "1", title: "Permit review", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=board`);
		await page.getByRole("button", { name: /Permit review/ }).click();
		const trigger = scenario === "stage" ? page.getByRole("button", { name: "Intake options", exact: true }) : scenario === "moveCard" ? page.getByRole("button", { name: "Move card", exact: true }) : scenario === "cardPriority" ? page.locator(".gx-wb-pick").filter({ hasText: "Priority:" }) : page.locator(".gx-wb-moveto-btn");
		await trigger.click();
		const item = page.getByRole("menuitem", { name: scenario === "stage" ? "Archive all 1 cards" : scenario === "moveCard" ? "Move to Triage" : scenario === "cardPriority" ? "Priority 2" : "Triage", exact: true });
		await item.focus();
		for (const legacy of [false, true]) {
			const unhandled = await item.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true })), legacy);
			await page.waitForTimeout(400);
			expect(unhandled).toBe(true);
			expect(await item.count()).toBe(1);
			expect(await item.evaluate((node) => document.activeElement === node)).toBe(true);
		}
		await page.keyboard.press("Escape");
		await item.waitFor({ state: "detached" });
		expect(await page.locator('[data-card-id="case-1"]').count()).toBe(1);
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
