import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("the shared new command creates and opens a deck like New deck", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const existing = { id: "deck-a", title: "Existing briefing", slides: [{ id: "s1", kind: "text", title: "Existing", body: "" }] as Record<string, unknown>[], updatedAt: "2026-01-01T00:00:00Z" };
	let created = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks" && req.method === "GET") return Response.json({ data: [existing] });
		if (path === "/gotham/api/v1/decks" && req.method === "POST") {
			created += 1;
			return Response.json({ id: `deck-new-${created}`, title: "Untitled briefing", slides: [{ id: "s1", kind: "text", title: "Title", body: "" }], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" });
		}
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(existing);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Existing");
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.waitForFunction(() => new URL(location.href).searchParams.get("deck")?.startsWith("deck-new-"));
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Title");
		expect(created).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
