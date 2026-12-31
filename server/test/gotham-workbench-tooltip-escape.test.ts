import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Workbench tooltips close on Escape but ignore composing Escape from any focus", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const gotham = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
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
		await list.waitFor();
		await list.focus();
		await list.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "List view" }).waitFor({ timeout: 5000 });
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		const search = page.getByRole("textbox", { name: "Search cards", exact: true });
		const composingEscape = async (init: KeyboardEventInit) => {
			await page.evaluate((eventInit) => {
				const key = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true, ...eventInit });
				document.activeElement?.dispatchEvent(key);
			}, init);
			await page.waitForTimeout(700);
			return page.locator(".bp6-tooltip").count();
		};
		expect(await composingEscape({ keyCode: 229, isComposing: false })).toBe(1);
		expect(await composingEscape({ isComposing: true })).toBe(1);
		await page.keyboard.press("Escape");
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await page.mouse.move(5, 500);
		await search.focus();
		await list.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "List view" }).waitFor({ timeout: 5000 });
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await composingEscape({ isComposing: true })).toBe(1);
		expect(await composingEscape({ keyCode: 229, isComposing: false })).toBe(1);
		await page.keyboard.press("Escape");
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
