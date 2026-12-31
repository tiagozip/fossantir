import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a pending object drop inserts and saves without changing the presented slide", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }, { id: "s2", kind: "text", title: "Closing", body: "" }], updatedAt: "2026-01-01T00:00:00Z" };
	const requested = Promise.withResolvers<void>();
	const held = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/api/v2/ontologies/fossantir/objects/Airport/APT-1") {
			requested.resolve();
			await held.promise;
			return Response.json({ __apiName: "Airport", __primaryKey: "APT-1", name: "Harbor airport" });
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator(".gx-sl-section", { hasText: "Overview" }).click();
		await page.locator(".gx-sl-stage").evaluate((stage) => {
			const data = new DataTransfer();
			data.setData("text/uri-list", `${location.origin}/workspace/dossier?object=Airport/APT-1`);
			stage.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
		});
		await requested.promise;
		await page.getByRole("button", { name: "Present", exact: true }).click();
		const presented = page.locator(".gx-sl-present-frame");
		expect(await presented.locator("h2").textContent()).toBe("Overview");
		expect(await presented.locator(".gx-sl-foot").textContent()).toBe("1 of 2");

		const saved = page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && response.url().endsWith("/decks/deck-a"));
		held.resolve();
		await saved;
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Overview", "Harbor airport", "Closing"]);
		expect(deck.slides[1]).toMatchObject({ kind: "object", object: { type: "Airport", pk: "APT-1" } });
		expect(await presented.locator("h2").textContent()).toBe("Overview");
		expect(await presented.locator(".gx-sl-foot").textContent()).toBe("1 of 3");
		await page.getByRole("button", { name: "Next slide", exact: true }).click();
		expect(await presented.locator(".gx-sl-foot").textContent()).toBe("2 of 3");
	} finally {
		held.resolve();
		await browser.close();
		server.stop(true);
	}
});
