import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a held archive key archives only the initial card in board and list views", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const cards = ["Permit review", "Records request", "Grant appeal"].map((title, index) => ({ id: `case-${index}`, type: "case", pk: String(index), title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: `2025-10-20T12:0${2 - index}:00Z`, log: [] }));
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		for (const [key, selector] of [["Delete", ".gx-wb-card"], ["Backspace", ".gx-wb-table tbody tr"]]) {
			await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
			if (key === "Backspace") await page.getByRole("button", { name: "List view", exact: true }).click();
			const card = page.locator(selector, { hasText: "Permit review" });
			const next = page.locator(selector, { hasText: "Records request" });
			await card.focus();
			await page.keyboard.down(key);
			await card.waitFor({ state: "detached" });
			await page.waitForFunction((sel) => document.activeElement?.matches(`${sel}[data-card-id=case-1]`), selector);
			await page.keyboard.down(key);
			await page.keyboard.up(key);
			expect(await next.count()).toBe(1);
			await next.dispatchEvent("keydown", { key, bubbles: true, isComposing: true });
			expect(await next.count()).toBe(1);
			await next.dispatchEvent("keydown", { key, bubbles: true, keyCode: 229 });
			expect(await next.count()).toBe(1);
			await page.keyboard.press(key);
			await next.waitFor({ state: "detached" });
			expect(await page.locator(selector).count()).toBe(1);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
