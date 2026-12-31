import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("object metadata retry ignores composing activation and restores search on ordinary Enter", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }] };
	const release = Promise.withResolvers<void>();
	let typeCalls = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		if (path.endsWith("/objectTypes")) {
			if (++typeCalls === 1) return new Response(null, { status: 503 });
			await release.promise;
			return Response.json({ data: [] });
		}
		return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const trigger = page.getByRole("button", { name: "Add object slide", exact: true });
		await trigger.click();
		const retry = page.getByRole("button", { name: "Retry object types", exact: true });
		await retry.focus();
		for (const key of ["Enter", " "]) {
			for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
				await retry.evaluate((button, init) => {
					button.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
					button.dispatchEvent(new KeyboardEvent("keyup", { key: init.key, bubbles: true, cancelable: true }));
				}, { key, ...composing });
				expect(await retry.count()).toBe(1);
				expect(await retry.evaluate((button) => button === document.activeElement)).toBe(true);
				expect(typeCalls).toBe(1);
			}
		}
		await retry.press("Enter");
		await page.getByLabel("Loading object types").waitFor();
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
		release.resolve();
		const search = page.getByPlaceholder("Search objects");
		await search.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("placeholder") === "Search objects");
		expect(await search.evaluate((input) => input === document.activeElement)).toBe(true);
		expect(typeCalls).toBe(2);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
