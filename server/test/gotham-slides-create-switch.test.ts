import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("switching decks while New deck is pending does not navigate away afterward", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const existing = { id: "deck-b", title: "Existing briefing", slides: [{ id: "s1", kind: "text", title: "Existing", body: "" }] as Record<string, unknown>[], updatedAt: "2026-01-01T00:00:00Z" };
	const held = Promise.withResolvers<void>();
	const requested = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks" && req.method === "GET") return Response.json({ data: [existing] });
		if (path === "/gotham/api/v1/decks" && req.method === "POST") {
			requested.resolve();
			await held.promise;
			return Response.json({ id: "deck-new", title: "Untitled briefing", slides: [{ id: "s1", kind: "text", title: "Title", body: "" }], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" });
		}
		if (path === "/gotham/api/v1/decks/deck-b") return Response.json(existing);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp`);
		await page.getByRole("button", { name: "New deck" }).first().click();
		await requested.promise;
		await page.locator(".gx-sl-picklist").getByRole("menuitem", { name: /Existing briefing/ }).click();
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Existing");
		held.resolve();
		await Bun.sleep(200);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-b");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Existing");
		await page.getByRole("button", { name: "Decks" }).click();
		await page.locator(".gx-sl-decks-menu").getByRole("menuitem", { name: "Untitled briefing" }).click();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Title");
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-new");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
