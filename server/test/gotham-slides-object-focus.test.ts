import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("opening menus and delayed object metadata preserve deliberately moved focus", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const gate = Promise.withResolvers<void>();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) { await gate.promise; return Response.json({ data: [] }); }
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const trigger = page.getByRole("button", { name: "Add object slide", exact: true });
		await trigger.click();
		await page.getByLabel("Loading object types").waitFor();
		const title = page.locator("#gx-sl-f-title");
		await title.focus();
		gate.resolve();
		await page.getByPlaceholder("Search objects").waitFor();
		await page.waitForTimeout(400);
		expect(await title.evaluate((input) => input === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByPlaceholder("Search objects").waitFor({ state: "hidden" });
		expect(await title.evaluate((input) => input === document.activeElement)).toBe(true);
		for (const name of ["Decks", "Export"]) {
			await page.getByRole("button", { name, exact: true }).click();
			await title.focus();
			await page.waitForTimeout(400);
			expect(await title.evaluate((input) => input === document.activeElement)).toBe(true);
			await page.keyboard.press("Escape");
			await page.waitForTimeout(350);
		}
	} finally {
		gate.resolve();
		await browser.close();
		server.stop(true);
	}
});
