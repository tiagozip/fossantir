import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("retry save ignores composing activation and persists on ordinary Enter", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (request.method === "PUT") {
				if (++writes === 1) return new Response(null, { status: 503 });
				Object.assign(deck, await request.json());
			}
			return Response.json(deck);
		}
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const title = page.locator("#gx-sl-f-title");
		await title.fill("Unsaved heading");
		const retry = page.getByRole("button", { name: "Retry Save", exact: true });
		await retry.focus();
		for (const key of ["Enter", " "]) {
			for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
				await retry.evaluate((button, init) => {
					button.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
					button.dispatchEvent(new KeyboardEvent("keyup", { key: init.key, bubbles: true, cancelable: true }));
				}, { key, ...composing });
				expect(await retry.count()).toBe(1);
				expect(await retry.evaluate((button) => button === document.activeElement)).toBe(true);
				expect(writes).toBe(1);
			}
		}
		await retry.press("Enter");
		await retry.waitFor({ state: "detached" });
		expect(writes).toBe(2);
		expect(deck.slides[0].title).toBe("Unsaved heading");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
