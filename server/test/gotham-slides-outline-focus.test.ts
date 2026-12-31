import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("deleting the final outline or thumbnail row keeps keyboard focus in the editor", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "text", title: "Overview", body: "Notes" }], updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (request.method === "PUT") Object.assign(deck, await request.json());
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByRole("button", { name: "Thumbnails", exact: true }).click();
		for (const selector of [".gx-sl-section", ".gx-sl-thumb"]) {
			await page.locator(selector).focus();
			await page.locator(selector).evaluate((node) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", keyCode: 229, bubbles: true, cancelable: true })));
			expect(await page.locator(selector).count()).toBe(1);
			await page.keyboard.press("Delete");
			await page.getByText("Empty deck", { exact: true }).waitFor();
			await page.waitForFunction(() => document.activeElement?.textContent === "Add text slide", undefined, { timeout: 3000 });
			expect(await page.getByRole("button", { name: "Add text slide", exact: true }).evaluate((button) => button === document.activeElement)).toBe(true);
			await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
			expect(deck.slides).toHaveLength(0);
			await page.keyboard.press("Enter");
			await page.locator("#gx-sl-f-title").waitFor();
			expect(await page.locator(selector).count()).toBe(1);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
