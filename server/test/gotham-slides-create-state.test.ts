import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a late creation failure does not overwrite a saved deck status", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-b", title: "Briefing B", slides: [{ id: "s-b", kind: "text", title: "Slide B", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") {
			if (request.method === "POST") { started.resolve(); await release.promise; return new Response("failed", { status: 503 }); }
			return Response.json({ data: [deck] });
		}
		if (path === "/gotham/api/v1/decks/deck-b") return Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp`);
		await page.getByRole("button", { name: "New deck", exact: true }).click();
		await started.promise;
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Briefing B", exact: true }).click();
		await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Slide B");
		const response = page.waitForResponse((value) => value.request().method() === "POST" && value.url().endsWith("/decks"));
		release.resolve();
		expect((await response).status()).toBe(503);
		await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		expect(await page.getByText("Could not create deck. Try again.").count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-b");
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
