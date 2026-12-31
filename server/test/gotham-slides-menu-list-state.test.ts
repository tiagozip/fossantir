import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("decks menu inside an open deck shows list loading and failure with a retry", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "text", title: "Slide A", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	let listCalls = 0;
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") {
			listCalls++;
			if (listCalls === 1) return new Response("down", { status: 503 });
			await release.promise;
			return Response.json({ data: [deck] });
		}
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		const retry = page.getByRole("menuitem", { name: "Could not load decks. Retry" });
		await retry.waitFor();
		await retry.press("Enter");
		const loading = page.getByRole("menuitem", { name: "Loading decks…" });
		await loading.waitFor();
		expect(await loading.getAttribute("aria-disabled")).toBe("true");
		const newDeck = page.getByRole("menuitem", { name: "New deck", exact: true });
		const newDeckFocused = () => newDeck.evaluate((node) => node === document.activeElement);
		expect(await newDeckFocused()).toBe(true);
		release.resolve();
		await page.getByRole("menuitem", { name: "Briefing" }).waitFor();
		expect(await newDeckFocused()).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await page.getByRole("menuitem", { name: "Delete deck", exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);
		expect(await page.getByRole("menuitem", { name: "Loading decks…" }).count()).toBe(0);
		expect(await page.getByRole("menuitem", { name: "New deck" }).count()).toBe(1);
		expect(listCalls).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
