import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("switching decks retains both pending autosaves", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = [
		{ id: "deck-a", title: "Alpha briefing", slides: [{ id: "s1", kind: "text", title: "Alpha", body: "" }], updatedAt: "2026-01-01T00:00:00Z" },
		{ id: "deck-b", title: "Beta briefing", slides: [{ id: "s2", kind: "text", title: "Beta", body: "" }], updatedAt: "2026-01-01T00:00:00Z" },
	];
	const writes: Record<string, unknown>[] = [];
	const pendingAlpha = Promise.withResolvers<void>();
	const releaseAlpha = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		const deck = decks.find((entry) => path === `/gotham/api/v1/decks/${entry.id}`);
		if (deck) {
			if (req.method === "PUT") {
				const body = await req.json() as Record<string, unknown>;
				writes.push({ id: deck.id, ...body });
				if (deck.id === "deck-a") {
					pendingAlpha.resolve();
					await releaseAlpha.promise;
				}
				Object.assign(deck, body);
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/?deck=deck-a`);
		await page.locator("#gx-sl-f-title").fill("Alpha edited");
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Beta briefing", exact: true }).click();
		await page.locator("#gx-sl-f-title").fill("Beta edited");
		await pendingAlpha.promise;
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Alpha briefing", exact: true }).click();
		expect(await page.locator(".gx-sl-status").innerText()).toBe("You have unsaved changes.");
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Beta briefing", exact: true }).click();
		releaseAlpha.resolve();
		await Bun.sleep(100);
		expect(await page.locator(".gx-sl-status").innerText()).toStartWith("Saved at");
		expect(writes.some((entry) => entry.id === "deck-a")).toBe(true);
		expect(writes.some((entry) => entry.id === "deck-b")).toBe(true);
		expect(decks.map((entry) => entry.slides[0].title)).toEqual(["Alpha edited", "Beta edited"]);
	} finally {
		releaseAlpha.resolve();
		await browser.close();
		server.stop(true);
	}
});
