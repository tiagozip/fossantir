import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("composing keys do not activate or navigate Workbench list rows", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const card = (id: string, title: string) => ({ id, title, type: "case", pk: id, stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] });
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card("one", "First case"), card("two", "Second case")] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.getByRole("button", { name: "List view" }).click();
		const rows = page.locator(".gx-wb-list tbody tr");
		await rows.first().focus();
		const send = (key: string) => rows.first().evaluate((row, key) => row.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: true })), key);
		expect(await send("Enter")).toBe(true);
		expect(await page.locator(".gx-wb-panel").count()).toBe(0);
		expect(await send("ArrowDown")).toBe(true);
		expect(await rows.first().evaluate((row) => document.activeElement === row)).toBe(true);
		const legacy = await rows.first().evaluate((row) => row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, keyCode: 229 })));
		expect(legacy).toBe(true);
		expect(await page.locator(".gx-wb-panel").count()).toBe(0);
		await rows.first().press("Enter");
		expect(await page.locator(".gx-wb-panel").count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
