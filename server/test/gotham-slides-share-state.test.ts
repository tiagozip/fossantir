import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("switching decks during a Share save skips the stale copy and feedback", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = ["a", "b"].map((id) => ({ id: `deck-${id}`, title: `Briefing ${id.toUpperCase()}`, slides: [{ id: `s-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "" }], updatedAt: "2026-01-01T00:00:00Z" }));
	const held = Promise.withResolvers<void>();
	const saving = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
		if (deck) {
			if (request.method === "PUT") {
				if (deck.id === "deck-a") { saving.resolve(); await held.promise; }
				Object.assign(deck, await request.json());
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			Object.assign(window, { copies: [] as string[] });
			Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { (window as unknown as { copies: string[] }).copies.push(text); } } });
		});
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").fill("Latest briefing A");
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await saving.promise;
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Briefing B", exact: true }).click();
		await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Slide B");
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await page.getByText("Link copied.", { exact: true }).waitFor();
		held.resolve();
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Briefing A", exact: true }).click();
		await page.getByText(/^Saved at /).waitFor();
		expect(decks[0].slides[0].title).toBe("Latest briefing A");
		expect(await page.evaluate(() => (window as unknown as { copies: string[] }).copies.map((href) => new URL(href).searchParams.get("deck")))).toEqual(["deck-b"]);
	} finally {
		held.resolve();
		await browser.close();
		server.stop(true);
	}
});
