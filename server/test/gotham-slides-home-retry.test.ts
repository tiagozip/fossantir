import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("deck-list retry ignores composing keyboard activation on Slides home", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser" });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	let lists = 0;
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return ++lists === 1 ? new Response(null, { status: 503 }) : Response.json({ data: [] });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<div id="root"></div><script type="module" src="/app.js"></script>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp`);
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.focus();
		for (const key of ["Enter", " "]) {
			for (const composing of [{ isComposing: true }, { keyCode: 229 }]) {
				await retry.evaluate((button, init) => {
					button.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
					button.dispatchEvent(new KeyboardEvent("keyup", { key: init.key, bubbles: true, cancelable: true }));
				}, { key, ...composing });
				expect(await retry.count()).toBe(1);
			expect(await retry.evaluate((button) => button === document.activeElement)).toBe(true);
				expect(lists).toBe(1);
			}
		}
		await retry.press("Enter");
		await page.getByRole("heading", { name: "No decks yet" }).waitFor();
		expect(lists).toBe(2);
		expect(await page.getByRole("button", { name: "Decks", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
