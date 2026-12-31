import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a late delete failure does not report an error on another deck", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = ["a", "b"].map((id) => ({ id: `deck-${id}`, title: `Briefing ${id.toUpperCase()}`, slides: [{ id: `s-${id}`, kind: "text", title: `Slide ${id.toUpperCase()}`, body: "" }], updatedAt: "2026-01-01T00:00:00Z" }));
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a" && request.method === "DELETE") { started.resolve(); await release.promise; return new Response("failed", { status: 503 }); }
		const deck = decks.find((item) => path === `/gotham/api/v1/decks/${item.id}`);
		if (deck) return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const decksButton = page.getByRole("button", { name: "Decks", exact: true });
		await decksButton.click();
		await page.getByRole("menuitem", { name: "Delete deck", exact: true }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete deck", exact: true }).click();
		await started.promise;
		await decksButton.click();
		await page.getByRole("menuitem", { name: "Briefing B", exact: true }).click();
		await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Slide B");
		const response = page.waitForResponse((value) => value.request().method() === "DELETE" && value.url().endsWith("/deck-a"));
		release.resolve();
		expect((await response).status()).toBe(503);
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByText("Could not delete deck. Try again.").count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-b");
		await decksButton.click();
		expect(await page.getByRole("menuitem", { name: "Briefing A", exact: true }).isVisible()).toBe(true);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
