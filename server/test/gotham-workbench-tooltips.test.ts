import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("icon-only Workbench buttons show hover tooltips and keep their layout", async () => {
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
		const before = await list.boundingBox();
		await list.focus();
		await list.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "List view" }).waitFor({ timeout: 5000 });
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		const search = page.getByRole("textbox", { name: "Search cards", exact: true });
		const composing = await list.evaluate((node) => {
			const key = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, isComposing: true, cancelable: true, bubbles: true });
			return { unhandled: node.dispatchEvent(key), retainedFocus: node === document.activeElement };
		});
		expect(composing).toEqual({ unhandled: true, retainedFocus: true });
		const legacy = await list.evaluate((node) => {
			const key = new KeyboardEvent("keydown", { key: "f", ctrlKey: true, keyCode: 229, cancelable: true, bubbles: true });
			return { unhandled: node.dispatchEvent(key), retainedFocus: node === document.activeElement };
		});
		expect(legacy).toEqual({ unhandled: true, retainedFocus: true });
		for (const chord of ["Control+f", "Meta+f"]) {
			await list.focus();
			await page.keyboard.press(chord);
			expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
		}
		await page.mouse.move(5, 500);
		await list.focus();
		await page.waitForTimeout(700);
		expect(await page.locator(".bp6-tooltip").count()).toBe(0);
		expect(await list.boundingBox()).toEqual(before);
		await page.getByRole("button", { name: "Time created", exact: true }).click();
		const sortItem = page.getByRole("menuitem", { name: "Title", exact: true });
		await sortItem.focus();
		await page.keyboard.press("Control+f");
		expect(await sortItem.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await sortItem.waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Reverse sort", exact: true }).hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Reverse sort" }).waitFor({ timeout: 5000 });
		await page.mouse.move(5, 500);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await page.getByRole("button", { name: /^Collapse / }).first().hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Collapse stage" }).waitFor({ timeout: 5000 });
		await page.mouse.move(5, 500);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await page.locator(".gx-wb-columns").getByRole("button", { name: /Permit review/ }).click();
		for (const name of ["Star card", "Open dossier", "Close details", "Show activity"]) {
			await page.getByRole("button", { name, exact: true }).hover();
			await page.locator(".bp6-tooltip").filter({ hasText: name }).waitFor({ timeout: 5000 });
			await page.mouse.move(5, 500);
			await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		}
		const addCard = page.getByRole("button", { name: "Add card", exact: true });
		expect(await addCard.getAttribute("title")).toBeNull();
		await addCard.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Add card" }).waitFor({ timeout: 5000 });
		expect(await page.locator(".bp6-tooltip").count()).toBe(1);
		await page.mouse.move(5, 500);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		const archive = page.getByRole("button", { name: "Archive selected card", exact: true });
		expect(await archive.getAttribute("title")).toBeNull();
		await archive.hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Archive selected card" }).waitFor({ timeout: 5000 });
		await page.mouse.move(5, 500);
		await page.locator(".bp6-tooltip").waitFor({ state: "detached", timeout: 5000 });
		await page.getByRole("button", { name: "Star card", exact: true }).click();
		await page.getByRole("button", { name: "Unstar card", exact: true }).hover();
		await page.locator(".bp6-tooltip").filter({ hasText: "Unstar card" }).waitFor({ timeout: 5000 });
	} finally {
		await browser.close();
		server.stop(true);
	}
});
