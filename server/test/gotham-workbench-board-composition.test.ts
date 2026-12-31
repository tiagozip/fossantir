import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("composing and already-handled board navigation keys do not move focus", async () => {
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
		const cards = page.locator(".gx-wb-card");
		await cards.first().focus();
		const composing = await cards.first().evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true, isComposing: true })));
		expect(composing).toBe(true);
		expect(await cards.first().evaluate((node) => document.activeElement === node)).toBe(true);
		const legacy = await cards.first().evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true, keyCode: 229 })));
		expect(legacy).toBe(true);
		expect(await cards.first().evaluate((node) => document.activeElement === node)).toBe(true);
		await cards.first().evaluate((node) => {
			node.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
		});
		expect(await cards.first().evaluate((node) => document.activeElement === node)).toBe(true);
		await cards.first().press("ArrowDown");
		expect(await cards.nth(1).evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
