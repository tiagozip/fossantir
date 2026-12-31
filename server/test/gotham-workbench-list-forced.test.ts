import { expect, test } from "bun:test";
import { chromium, type Locator } from "playwright";

test("selected card and list row stay distinguishable in forced colors", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const css = await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	const card = (id: string, title: string) => ({ id, type: "case", pk: id, title, stage: "intake", priority: 1, checks: [false, false, false, false], assignee: "", created: "2025-10-20T12:00:00Z", log: [] });
	const server = Bun.serve({
		port: 0,
		fetch: (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css ?? "", { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [card("a", "Permit review"), card("b", "Records request")] });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.emulateMedia({ forcedColors: "active" });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		const outlineOf = (target: Locator) => target.evaluate((node) => getComputedStyle(node).outlineStyle);
		const reverse = page.getByRole("button", { name: "Reverse sort", exact: true });
		expect(await outlineOf(reverse)).toBe("none");
		await reverse.click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		expect(await outlineOf(reverse)).toBe("solid");
		const cards = page.locator(".gx-wb-columns .gx-wb-card");
		await cards.first().waitFor();
		await cards.nth(1).click();
		const outline = (n: number) => cards.nth(n).evaluate((node) => getComputedStyle(node).outlineStyle);
		expect(await outline(1)).toBe("solid");
		expect(await outline(0)).toBe("none");
		const board = page.getByRole("button", { name: "Board view", exact: true });
		const listView = page.getByRole("button", { name: "List view", exact: true });
		expect(await board.getAttribute("aria-pressed")).toBe("true");
		expect(await outlineOf(board)).toBe("solid");
		expect(await outlineOf(listView)).toBe("none");
		await page.getByRole("button", { name: "List view", exact: true }).click();
		expect(await listView.getAttribute("aria-pressed")).toBe("true");
		expect(await board.getAttribute("aria-pressed")).toBe("false");
		const rows = page.locator(".gx-wb-table tbody tr");
		await rows.first().waitFor();
		await rows.nth(1).click();
		const first = (n: number) => rows.nth(n).locator("td").first().evaluate((node) => getComputedStyle(node).borderLeftWidth);
		expect(await rows.nth(1).getAttribute("class")).toContain("gx-on");
		expect(await first(1)).toBe("2px");
		expect(await first(0)).not.toBe("2px");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
