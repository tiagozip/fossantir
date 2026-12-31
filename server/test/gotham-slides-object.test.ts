import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("object slide search inserts a real object after the current slide", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }] as Record<string, unknown>[], updatedAt: "2026-01-01T00:00:00Z" };
	let openCalls = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Airport", displayName: "Airport", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, city: { displayName: "City", dataType: { type: "string" } } } }] });
		if (path === "/api/v2/ontologies/fossantir/objects/Airport") return Response.json({ data: [{ __apiName: "Airport", __primaryKey: "APT-1", name: "Harbor airport", city: "Rotterdam" }] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			else openCalls += 1;
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.getByRole("button", { name: "Add object slide", exact: true }).click();
		await page.getByLabel("Search objects", { exact: true }).fill("Harbor");
		await page.getByRole("menuitem", { name: "Harbor airport Airport" }).or(page.getByRole("option", { name: "Harbor airport Airport" })).click();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(openCalls).toBe(1);
		expect(deck.slides).toHaveLength(2);
		expect(deck.slides[0].title).toBe("Overview");
		expect(deck.slides[1]).toMatchObject({ title: "Harbor airport", kind: "object", object: { type: "Airport", pk: "APT-1", props: [["Name", "Harbor airport"], ["City", "Rotterdam"]] } });
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Harbor airport");
		expect(await page.getByRole("button", { name: "Open in Dossier" }).count()).toBe(1);
		await page.getByRole("button", { name: "Hide form" }).click();
		expect(await page.locator("#gx-sl-f-title").count()).toBe(0);
		await page.getByRole("button", { name: "Show form" }).click();
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Harbor airport");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
