import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["archive", "move"])("stage %s all keeps keyboard focus on the stage options trigger", async (action) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const card = (id: string, title: string) => ({ id, type: "case", pk: id, title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] });
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card("a", "Permit review"), card("b", "Records request"), { ...card("c", "Grant appeal"), stage: "review" }] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		await page.locator(".gx-wb-columns .gx-wb-card").first().waitFor();
		const options = page.getByRole("button", { name: "Intake options", exact: true });
		await options.focus();
		await page.keyboard.press("Enter");
		if (action === "archive") {
			const item = page.getByRole("menuitem", { name: "Archive all 2 cards", exact: true });
			await item.waitFor();
			await item.focus();
			await page.keyboard.press("Enter");
		} else {
			const item = page.getByRole("menuitem", { name: /^Move all 2 cards to/ });
			await item.waitFor();
			await item.focus();
			await page.keyboard.press("ArrowRight");
			const target = page.getByRole("menuitem", { name: "Triage", exact: true });
			await target.waitFor();
			await target.focus();
			await page.keyboard.press("Enter");
		}
		await page.getByRole("menuitem", { name: /^Archive all|^Triage$/ }).first().waitFor({ state: "detached", timeout: 5000 });
		await page.waitForTimeout(600);
		expect(await page.locator('.gx-wb-col[aria-label="Intake"] .gx-wb-card').count()).toBe(0);
		expect(await options.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
