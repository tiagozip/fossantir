import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a Workbench tooltip is pointer-transparent and never blocks the control beside it", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = (await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text()) + (await Bun.file(`${import.meta.dir}/../../web/gotham/workbench-portal.css`).text());
	const card = { id: "case-0", type: "case", pk: "0", title: "Permit review", stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] };
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		const list = page.getByRole("button", { name: "List view", exact: true });
		const board = page.getByRole("button", { name: "Board view", exact: true });
		await list.waitFor();
		await list.hover();
		const tip = page.locator(".bp6-tooltip").filter({ hasText: "List view" });
		await tip.waitFor({ timeout: 5000 });
		expect(await tip.evaluate((node) => ({ portal: !!node.closest(".gx-wb-portal"), events: getComputedStyle(node).pointerEvents }))).toEqual({ portal: true, events: "none" });
		const covered = await tip.evaluate((node) => {
			const rect = node.getBoundingClientRect();
			const target = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
			return target ? node.contains(target) : false;
		});
		expect(covered).toBe(false);
		await board.click();
		expect(await board.getAttribute("aria-pressed")).toBe("true");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
