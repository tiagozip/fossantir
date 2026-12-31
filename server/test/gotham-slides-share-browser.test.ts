import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides Share reports save failure, successful copy, and clipboard denial", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	let writes = 0;
	const holdSave = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") {
				writes += 1;
				if (writes === 1) return new Response("unavailable", { status: 503 });
				if (writes === 2) await holdSave.promise;
				Object.assign(deck, await req.json());
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
		const page = await context.newPage();
		await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
		await page.clock.pauseAt(new Date("2026-01-02T00:00:00Z"));
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const share = page.getByRole("button", { name: "Share", exact: true });
		const copied = page.getByText("Link copied.");
		await page.locator("#gx-sl-f-title").fill("Shared update");
		expect(writes).toBe(0);
		await share.click();
		await page.getByText("Could not save changes. Select Save to retry.").waitFor();
		expect(await copied.count()).toBe(0);
		expect(deck.slides[0].title).toBe("Overview");
		await Promise.all([
			page.waitForRequest((request) => request.method() === "PUT" && new URL(request.url()).pathname === "/gotham/api/v1/decks/deck-a"),
			share.click(),
		]);
		expect(await copied.count()).toBe(0);
		await page.evaluate(() => history.replaceState(null, "", "/workspace/slidesHomeApp?deck=another"));
		holdSave.resolve();
		await copied.waitFor();
		expect(deck.slides[0].title).toBe("Shared update");
		expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("deck=deck-a");
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
		await share.click();
		await page.getByText("Could not copy link. Copy the page address to share.").waitFor();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("another");
	} finally {
		holdSave.resolve();
		await browser.close();
		server.stop(true);
	}
});
