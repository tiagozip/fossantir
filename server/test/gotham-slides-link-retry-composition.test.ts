import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("opening-deck retry ignores composing activation before ordinary recovery", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	let reads = 0;
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (++reads === 1) return new Response(null, { status: 503 });
			await release.promise;
			return Response.json(deck);
		}
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const retry = page.getByRole("button", { name: "Retry opening deck", exact: true });
		await retry.focus();
		for (const key of ["Enter", " "]) {
			for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
				await retry.evaluate((button, init) => {
					button.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
					button.dispatchEvent(new KeyboardEvent("keyup", { key: init.key, bubbles: true, cancelable: true }));
				}, { key, ...composing });
				expect(await retry.getAttribute("disabled")).toBe(null);
				expect(await retry.evaluate((button) => button === document.activeElement)).toBe(true);
				expect(reads).toBe(1);
			}
		}
		await retry.press("Enter");
		const decks = page.getByRole("button", { name: "Decks", exact: true });
		expect(await decks.evaluate((button) => button === document.activeElement)).toBe(true);
		release.resolve();
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Overview");
		expect(reads).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
