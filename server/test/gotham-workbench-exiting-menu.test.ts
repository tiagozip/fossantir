import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["Enter", "Space", "Space-trap", "Space-open", "Space-outside", "Move-card", "Navigate", "Hash"])("Escape cancels a closing Workbench menu before %s can activate its old action", async (key) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const css = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/boards/board") return Response.json({ id: "board", name: "Case review", cards: [{ id: "case-1", type: "case", pk: "1", title: "Permit review", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const handlers = new Set<EventListenerOrEventListenerObject>();
			const add = document.addEventListener.bind(document);
			const remove = document.removeEventListener.bind(document);
			document.addEventListener = ((type, listener, options) => {
				if (type === "keydown" && options === true) handlers.add(listener);
				add(type, listener, options);
			}) as typeof document.addEventListener;
			document.removeEventListener = ((type, listener, options) => {
				if (type === "keydown" && options === true) handlers.delete(listener);
				remove(type, listener, options);
			}) as typeof document.removeEventListener;
			Object.assign(window, { menuListenerCount: () => handlers.size });
		});
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=board`);
		await page.getByRole("button", { name: /Permit review/ }).click();
		if (key === "Move-card") {
			await page.getByRole("button", { name: "Move card", exact: true }).click();
			const move = page.getByRole("menuitem", { name: "Move to Triage", exact: true });
			await move.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			await page.waitForTimeout(350);
			expect(await page.locator('[data-card-id="case-1"]').evaluate((node) => node.closest(".gx-wb-col")?.textContent)).toContain("Intake");
			return;
		}
		if (key === "Navigate" || key === "Hash") {
			const count = () => page.evaluate(() => (window as unknown as { menuListenerCount: () => number }).menuListenerCount());
			const baseline = await count();
			await page.getByRole("button", { name: "More actions", exact: true }).click();
			await page.getByRole("menuitem", { name: "Archive card", exact: true }).waitFor();
			expect(await count()).toBeGreaterThan(baseline);
			await page.evaluate((hashOnly) => { history.pushState(null, "", hashOnly ? "#overview" : "?board=other"); dispatchEvent(new PopStateEvent("popstate")); }, key === "Hash");
			if (key === "Hash") {
				const archive = page.getByRole("menuitem", { name: "Archive card", exact: true });
				await archive.focus();
				await page.keyboard.press("Escape");
				await page.keyboard.press("Enter");
				await page.waitForTimeout(350);
				expect(await page.locator('[data-card-id="case-1"]').count()).toBe(1);
				return;
			}
			await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			expect(await count()).toBe(baseline);
			return;
		}
		const more = page.getByRole("button", { name: "More actions", exact: true });
		const archive = page.getByRole("menuitem", { name: "Archive card", exact: true });
		if (!key.startsWith("Space-o")) {
			await more.click();
			await archive.waitFor({ timeout: 5000 });
		}
		for (let attempt = 0; attempt < 5; attempt++) {
			if (key.startsWith("Space-o")) {
				await more.focus();
				await page.keyboard.down("Space");
				await archive.waitFor({ timeout: 5000 });
			} else if (!(await archive.isVisible())) await more.click();
			if (key === "Space" || key === "Space-trap") {
				if (key === "Space-trap") await archive.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' bp6-overlay ')][1]").locator(".bp6-overlay-start-focus-trap").focus();
				else await more.focus();
				await page.keyboard.down("Space");
			} else if (key === "Enter") await archive.focus();
			if (key === "Space-outside") await page.locator(".gx-wb-panel-bar").click({ position: { x: 2, y: 2 } });
			else await page.keyboard.press("Escape");
			if (key === "Space-trap") await page.waitForTimeout(400);
			if (key.startsWith("Space")) await page.keyboard.up("Space");
			else await page.keyboard.press("Enter");
			await page.waitForTimeout(350);
			if (key.startsWith("Space")) await archive.waitFor({ state: "hidden", timeout: 3000 }).catch(() => undefined);
			if (key.startsWith("Space")) expect(await archive.isVisible()).toBe(false);
			expect(await page.locator('[data-card-id="case-1"]').count()).toBe(1);
			expect(await page.getByRole("button", { name: "Close details" }).count()).toBe(1);
		}
		if (!(await archive.isVisible())) {
			await more.focus();
			await more.press("Space");
		}
		await archive.waitFor({ timeout: 5000 });
		await archive.press("Enter");
		await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
		expect(await page.locator('[data-card-id="case-1"]').count()).toBe(0);
	} finally {
		await browser.close();
		await server.stop(true);
	}
});
