import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides menus preserve immediate Escape to Tab focus handoff", async () => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + await Bun.file(`${root}/web/gotham/slides.css`).text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "text", title: "Overview", body: "Notes" }], updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const objectSlide = page.getByRole("button", { name: "Add object slide", exact: true });
		await objectSlide.click();
		await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects");
		await page.evaluate(() => {
			const input = document.activeElement as HTMLInputElement;
			input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }));
		});
		await page.waitForTimeout(350);
		expect(await page.getByPlaceholder("Search objects").isVisible()).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByPlaceholder("Search objects").waitFor({ state: "hidden" });
		for (const key of ["Enter", "Space"]) {
			await objectSlide.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects");
			await page.keyboard.down(key);
			await page.keyboard.press("Escape");
			await page.keyboard.up(key);
			expect(await objectSlide.getAttribute("aria-expanded")).toBe("false");
			await page.getByPlaceholder("Search objects").waitFor({ state: "hidden" });
		}
		for (let attempt = 0; attempt < 20; attempt++) {
			await objectSlide.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(350);
			expect(await page.getByRole("button", { name: "Delete slide", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
		}
		for (const name of ["Decks", "Export"]) {
			const trigger = page.getByRole("button", { name, exact: true });
			for (const key of ["Enter", "Space"]) {
				await trigger.click();
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
				const menu = page.locator('.bp6-overlay-open [role="menu"]');
				await page.keyboard.down(key);
				await page.keyboard.up(key);
				expect(await trigger.getAttribute("aria-expanded")).toBe("false");
				await menu.waitFor({ state: "hidden" });
			}
			for (let attempt = 0; attempt < 20; attempt++) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
				await page.keyboard.press("Escape");
				await page.keyboard.press(attempt % 2 === 0 ? "Tab" : "Shift+Tab");
				await page.waitForTimeout(350);
				expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.bp6-portal')))).toBe(false);
				expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(false);
				expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
			}
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			const title = page.locator("#gx-sl-f-title");
			await title.click();
			await page.waitForTimeout(350);
			expect(await title.evaluate((input) => input === document.activeElement)).toBe(true);
			await trigger.click();
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
			expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
			expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
