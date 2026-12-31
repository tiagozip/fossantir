import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["during", "after"])("a pending new deck does not navigate when creation finishes %s presentation", async (timing) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const existing = { id: "deck-a", title: "Briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }, { id: "s2", kind: "text", title: "Next", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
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
			return Response.json({ id: "deck-new", title: "New briefing", slides: [{ id: "new", kind: "text", title: "New title", body: "" }], updatedAt: "2026-01-01T00:00:00Z" });
		}
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(existing);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByRole("button", { name: "Decks" }).click();
		await page.getByRole("menuitem", { name: "New deck" }).click();
		await requested.promise;
		await page.getByRole("button", { name: "Present", exact: true }).click();
		await page.locator(".gx-sl-present").waitFor();
		const exit = page.getByRole("button", { name: "Exit presentation", exact: true });
		if (timing === "after") {
			await exit.click();
			await page.locator("#gx-sl-f-title").waitFor();
		}
		const created = page.waitForResponse((response) => response.ok() && response.request().method() === "POST" && new URL(response.url()).pathname === "/gotham/api/v1/decks");
		held.resolve();
		await (await created).finished();
		if (timing === "during") {
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			expect(await page.locator(".gx-sl-present h2").textContent()).toBe("Overview");
			await exit.click();
		}
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		const newDeck = page.getByRole("menuitem", { name: "New briefing", exact: true });
		await newDeck.waitFor();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-a");
		await newDeck.click();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-new");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("New title");
	} finally {
		held.resolve();
		await browser.close();
		server.stop(true);
	}
});
