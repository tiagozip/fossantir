import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("an older save response does not mark newer edits as saved", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Alpha briefing", slides: [{ id: "s1", kind: "text", title: "Alpha", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const started = Promise.withResolvers<void>();
	const releaseFirst = Promise.withResolvers<void>();
	const saved: string[] = [];
	const secondStarted = Promise.withResolvers<void>();
	const releaseSecond = Promise.withResolvers<void>();
	let calls = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") {
				const body = await req.json() as typeof deck;
				calls += 1;
				if (calls === 1) {
					started.resolve();
					await releaseFirst.promise;
				} else {
					secondStarted.resolve();
					await releaseSecond.promise;
				}
				saved.push(body.slides[0].title);
				Object.assign(deck, body);
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").fill("First edit");
		await started.promise;
		await page.locator("#gx-sl-f-title").fill("Second edit");
		releaseFirst.resolve();
		await secondStarted.promise;
		expect(await page.locator(".gx-sl-status").innerText()).toBe("You have unsaved changes.");
		releaseSecond.resolve();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(saved).toEqual(["First edit", "Second edit"]);
		expect(deck.slides[0].title).toBe("Second edit");
	} finally {
		releaseFirst.resolve();
		releaseSecond.resolve();
		await browser.close();
		server.stop(true);
	}
});
