import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("legacy composition Escape does not clear search or close details", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const card = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/one") return Response.json({ id: "one", name: "Cases", cards: [card] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.getByRole("button", { name: /Library access/ }).click();
		const input = page.getByRole("textbox", { name: "Search cards" });
		await input.fill("Library");
		const send = (selector: string) => page.locator(selector).evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true })));
		expect(await send('input[aria-label="Search cards"]')).toBe(true);
		expect(await input.inputValue()).toBe("Library");
		await page.getByRole("button", { name: "Star card" }).focus();
		expect(await send('button[aria-label="Star card"]')).toBe(true);
		expect(await page.getByRole("button", { name: "Close details" }).count()).toBe(1);
		await page.keyboard.press("Escape");
		expect(await page.getByRole("button", { name: "Close details" }).count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
