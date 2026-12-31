import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("late Share confirmation does not hide a newer save failure", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "one", kind: "text", title: "Overview", body: "Notes" }], updatedAt: "2026-01-01T00:00:00Z" };
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (request.method === "PUT") {
				writes++;
				if (writes > 1) return new Response("unavailable", { status: 503 });
				Object.assign(deck, await request.json());
			}
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", { value: { writeText: () => new Promise<void>((resolve) => Object.assign(window, { finishCopy: resolve })) } });
		});
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await page.waitForFunction(() => typeof (window as unknown as { finishCopy?: () => void }).finishCopy === "function");
		await page.locator("#gx-sl-f-title").fill("Newer unsaved heading");
		await page.getByRole("button", { name: "Retry Save", exact: true }).waitFor();
		await page.evaluate(() => (window as unknown as { finishCopy: () => void }).finishCopy());
		await page.waitForTimeout(200);
		expect(await page.getByRole("button", { name: "Retry Save", exact: true }).count()).toBe(1);
		expect(await page.getByText("Link copied.", { exact: true }).count()).toBe(0);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Newer unsaved heading");
		expect(writes).toBeGreaterThanOrEqual(2);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
