import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("opening related resources and Dossier waits for a successful deck save", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "object", title: "Overview", body: "", object: { type: "Airport", pk: "APT-1", title: "Harbor airport", props: [] }, template: { related: { maps: [{ rid: "map-harbor", type: "gaia-map", name: "Harbor map" }] } } }], updatedAt: "2026-01-01T00:00:00Z" };
	const saveRequested = Promise.withResolvers<void>();
	const allowSave = Promise.withResolvers<void>();
	const staleSaveRequested = Promise.withResolvers<void>();
	const allowStaleSave = Promise.withResolvers<void>();
	let holdStaleSave = false;
	let attempts = 0;
	let persistedTitle = "";
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") {
				attempts += 1;
				const body = await req.json() as typeof deck;
				if (attempts === 1) return new Response("unavailable", { status: 503 });
				saveRequested.resolve();
				if (holdStaleSave) {
					staleSaveRequested.resolve();
					await allowStaleSave.promise;
				} else await allowSave.promise;
				persistedTitle = body.slides[0].title;
			}
			return Response.json(deck);
		}
		if (path === "/workspace/gaiaHomeApp") return new Response("Map opened");
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").fill("Unsaved edit");
		await page.getByRole("link", { name: "Harbor map" }).click();
		await page.getByText("Could not save changes. Select Save to retry.").waitFor();
		expect(new URL(page.url()).pathname).toBe("/workspace/slidesHomeApp");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Unsaved edit");
		await page.getByRole("link", { name: "Harbor map" }).click();
		await saveRequested.promise;
		expect(new URL(page.url()).pathname).toBe("/workspace/slidesHomeApp");
		allowSave.resolve();
		await page.waitForURL("**/workspace/gaiaHomeApp?map=map-harbor");
		expect(persistedTitle).toBe("Unsaved edit");
		await page.goBack();
		await page.locator("#gx-sl-f-title").fill("Dossier edit");
		await page.getByRole("button", { name: "Open in Dossier" }).click();
		await page.waitForURL("**/workspace/dossier?object=Airport/APT-1");
		expect(persistedTitle).toBe("Dossier edit");
		await page.goBack();
		holdStaleSave = true;
		await page.locator("#gx-sl-f-title").fill("Stale navigation");
		await page.getByRole("button", { name: "Open in Dossier" }).click();
		await staleSaveRequested.promise;
		await page.locator("#gx-sl-f-title").fill("Newer edit");
		allowStaleSave.resolve();
		await Bun.sleep(100);
		expect(new URL(page.url()).pathname).toBe("/workspace/slidesHomeApp");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Newer edit");
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(persistedTitle).toBe("Newer edit");
	} finally {
		allowSave.resolve();
		allowStaleSave.resolve();
		await browser.close();
		server.stop(true);
	}
});
