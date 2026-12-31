import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("moving and deleting slides retain focus at disabled boundaries", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "text", title: "Slide A", body: "" }, { id: "s-b", kind: "text", title: "Slide B", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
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
		const up = page.getByRole("button", { name: "Move slide up", exact: true });
		const down = page.getByRole("button", { name: "Move slide down", exact: true });
		await page.locator("#gx-sl-f-title").waitFor();
		await down.focus();
		await down.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Move slide up", undefined, { timeout: 3000 });
		expect(await down.isDisabled()).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Move slide down", undefined, { timeout: 3000 });
		expect(await up.isDisabled()).toBe(true);
		const remove = page.getByRole("button", { name: "Delete slide", exact: true });
		await remove.focus();
		await remove.press("Enter");
		await remove.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent === "Add text slide", undefined, { timeout: 3000 });
		expect(await remove.isDisabled()).toBe(true);
		expect(await page.getByText("Empty deck", { exact: true }).count()).toBe(1);
		await page.keyboard.press("Enter");
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator(".gx-sl-section").count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
