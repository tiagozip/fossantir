import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Workbench menu navigation preserves composing focus and resumes after composition", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards/board") return Response.json({ id: "board", name: "Case review", cards: [{ id: "case-1", type: "case", pk: "1", title: "Permit review", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=board`);
		await page.getByRole("button", { name: "Time created", exact: true }).click();
		const title = page.getByRole("menuitem", { name: "Title", exact: true });
		await title.focus();
		for (const legacy of [false, true]) {
			const unhandled = await title.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true })), legacy);
			await page.waitForTimeout(400);
			expect(unhandled).toBe(true);
			expect(await title.count()).toBe(1);
			expect(await title.evaluate((node) => document.activeElement === node)).toBe(true);
		}
		await page.keyboard.press("Escape");
		await title.waitFor({ state: "detached" });
		await page.getByRole("button", { name: /Permit review/ }).click();
		await page.getByRole("button", { name: "Star card", exact: true }).evaluate(async (node) => {
			node.focus();
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		});
		expect(await page.getByRole("button", { name: "Close details", exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "More actions", exact: true }).click();
		const first = page.getByRole("menuitem", { name: "Open dossier", exact: true });
		await first.focus();
		for (const legacy of [false, true]) {
			const state = await first.evaluate((node, legacy) => {
				const event = new KeyboardEvent("keydown", { key: "Tab", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true });
				node.dispatchEvent(event);
				return { focused: document.activeElement === node, prevented: event.defaultPrevented, connected: node.isConnected };
			}, legacy);
			await page.waitForTimeout(400);
			expect(state).toEqual({ focused: true, prevented: false, connected: true });
			expect(await first.count()).toBe(1);
		}
		for (const legacy of [false, true]) {
			await first.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true })), legacy);
			await page.waitForTimeout(400);
			expect(await first.count()).toBe(1);
			expect(await first.evaluate((node) => document.activeElement === node)).toBe(true);
		}
		for (const legacy of [false, true]) {
			for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
				const state = await first.evaluate((node, { key, legacy }) => {
					node.focus();
					const event = new KeyboardEvent("keydown", { key, isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true });
					node.dispatchEvent(event);
					return { focused: document.activeElement === node, prevented: event.defaultPrevented };
				}, { key, legacy });
				expect(state).toEqual({ focused: true, prevented: false });
			}
		}
		await first.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Add to graph", exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.locator('[data-card-id="case-1"]').click({ button: "right" });
		const copy = page.getByRole("menuitem", { name: "Copy title", exact: true });
		await copy.focus();
		for (const legacy of [false, true]) {
			const unhandled = await copy.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true })), legacy);
			await page.waitForTimeout(400);
			expect(unhandled).toBe(true);
			expect(await copy.count()).toBe(1);
			expect(await copy.evaluate((node) => document.activeElement === node)).toBe(true);
		}
		for (const legacy of [false, true]) {
			const state = await copy.evaluate((node, legacy) => {
				const event = new KeyboardEvent("keydown", { key: "ArrowDown", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true });
				node.dispatchEvent(event);
				return { focused: document.activeElement === node, prevented: event.defaultPrevented };
			}, legacy);
			expect(state).toEqual({ focused: true, prevented: false });
		}
		for (const legacy of [false, true]) {
			const state = await copy.evaluate((node, legacy) => {
				const event = new KeyboardEvent("keydown", { key: "Tab", isComposing: !legacy, keyCode: legacy ? 229 : 0, bubbles: true, cancelable: true });
				node.dispatchEvent(event);
				return { focused: document.activeElement === node, prevented: event.defaultPrevented, connected: node.isConnected };
			}, legacy);
			expect(state).toEqual({ focused: true, prevented: false, connected: true });
		}
		await copy.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Copy properties", exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("button", { name: "Star card", exact: true }).focus();
		await page.waitForTimeout(400);
		await page.keyboard.press("Escape");
		expect(await page.getByRole("button", { name: "Close details", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
