import { expect, test } from "bun:test";
import { chromium, type Locator, type Page } from "playwright";

const tabTo = async (page: Page, target: Locator) => {
	for (let i = 0; i < 20; i++) {
		await page.keyboard.press("Tab");
		if (await target.evaluate((node) => node === document.activeElement)) return;
	}
	throw new Error("target not reached by Tab");
};

const ring = (target: Locator) => target.evaluate((node) => { const style = getComputedStyle(node); return [style.outlineStyle, style.outlineWidth, style.outlineColor, style.outlineOffset].join(" "); });

test("keyboard focus on cards and list rows shows the blue dark-theme ring", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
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
		const page = await browser.newPage({ viewport: { width: 1400, height: 700 } });
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		const cards = page.locator(".gx-wb-columns .gx-wb-card");
		await cards.first().waitFor();
		await page.getByRole("textbox", { name: "Search cards" }).focus();
		await tabTo(page, cards.first());
		expect(await ring(cards.first())).toBe("solid 2px rgb(138, 187, 255) 1px");
		expect(await ring(cards.nth(1))).not.toContain("rgb(138, 187, 255)");
		const list = page.getByRole("button", { name: "List view", exact: true });
		await list.click();
		const rows = page.locator(".gx-wb-table tbody tr");
		await rows.first().waitFor();
		await list.focus();
		await tabTo(page, rows.first());
		expect(await ring(rows.first())).toBe("solid 2px rgb(138, 187, 255) -2px");
		await rows.first().click();
		await page.mouse.move(5, 650);
		await page.getByRole("textbox", { name: "Search cards" }).click();
		await rows.nth(1).click();
		expect(await ring(rows.nth(1))).not.toContain("rgb(138, 187, 255)");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
