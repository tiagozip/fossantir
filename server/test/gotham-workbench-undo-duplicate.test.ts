import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([false, true])("Undo archive preserves re-added objects (bulk=%s)", async (bulk) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const card = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] };
	let stored = { name: "Cases", cards: bulk ? [card, { ...card, id: "other", pk: "other", title: "Permit review" }] : [card] };
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/one") {
			if (request.method === "PUT") { writes++; stored = await request.json() as typeof stored; }
			return Response.json({ id: "one", ...stored });
		}
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", pluralDisplayName: "Cases", properties: {} }] });
		if (path.endsWith("/objects/case") || path.endsWith("/objects/case/search")) return Response.json({ data: [{ __apiName: "case", __primaryKey: "case", title: "Library access" }], totalCount: "1" });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		page.setDefaultTimeout(15000);
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.clock.install();
		await page.clock.pauseAt(new Date(Date.now() + 5000));
		if (bulk) {
			await page.getByRole("button", { name: "Intake options" }).click();
			await page.getByRole("menuitem", { name: "Archive all 2 cards" }).click();
			await page.clock.runFor(10);
			await page.getByText("2 cards archived", { exact: true }).waitFor();
		} else {
			const original = page.getByRole("button", { name: /Library access/ });
			await original.focus();
			await page.keyboard.press("Delete");
			await page.getByText("Card archived", { exact: true }).waitFor();
		}
		await page.getByRole("button", { name: "Add card", exact: true }).first().click();
		await page.getByRole("combobox", { name: "Search objects to add" }).fill("Library");
		await page.clock.runFor(300);
		await page.getByRole("option", { name: /Library access/ }).first().click({ timeout: 15000 });
		await page.clock.runFor(500);
		for (let i = 0; i < 100 && stored.cards.length < (bulk ? 3 : 2); i++) await Bun.sleep(50);
		const writesBeforeUndo = writes;
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		await page.getByText(bulk ? "1 card restored, 1 not restored because they already have active cards" : "Card not restored: this object already has an active card", { exact: true }).waitFor();
		await page.clock.runFor(1000);
		if (bulk) {
			for (let i = 0; i < 100 && writes === writesBeforeUndo; i++) await Bun.sleep(50);
			expect(writes).toBe(writesBeforeUndo + 1);
		} else expect(writes).toBe(writesBeforeUndo);
		expect(await page.locator(".gx-wb-card").count()).toBe(bulk ? 2 : 1);
		expect(stored.cards[0]).toMatchObject({ id: "case", archived: true });
		expect(stored.cards[0].log.map((entry) => entry.text)).not.toContain("Restored");
		expect(stored.cards.filter((item) => !(item as typeof card & { archived?: boolean }).archived)).toHaveLength(bulk ? 2 : 1);
		if (bulk) expect(stored.cards[1].log.map((entry) => entry.text)).toContain("Restored");
		await page.reload();
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await page.locator(".gx-wb-card").count()).toBe(bulk ? 2 : 1);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
