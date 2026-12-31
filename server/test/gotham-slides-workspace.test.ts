import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("objects sent to the workspace land as object slides after the current slide", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }, { id: "s2", kind: "text", title: "Closing", body: "" }] as Record<string, unknown>[], updatedAt: "2026-01-01T00:00:00Z" };
	const secondDeck = { id: "deck-b", title: "Regional briefing", slides: [{ id: "s3", kind: "text", title: "Regional overview", body: "" }] as Record<string, unknown>[], updatedAt: deck.updatedAt };
	let objectRequests = 0;
	const type = { apiName: "Airport", displayName: "Airport", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, city: { displayName: "City", dataType: { type: "string" } } } };
	const objects: Record<string, Record<string, string>> = {
		"APT-1": { __apiName: "Airport", __primaryKey: "APT-1", name: "Harbor airport", city: "Rotterdam" },
		"APT-2": { __apiName: "Airport", __primaryKey: "APT-2", name: "Delta airfield", city: "Breda" },
	};
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const url = new URL(req.url);
		if (url.pathname === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (url.pathname === "/gotham/api/v1/decks") return Response.json({ data: [deck, secondDeck] });
		if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [type] });
		const object = url.pathname.match(/^\/api\/v2\/ontologies\/fossantir\/objects\/Airport\/(.+)$/);
		if (object) {
			objectRequests++;
			const record = objects[decodeURIComponent(object[1])];
			return record ? Response.json(record) : new Response("missing", { status: 404 });
		}
		const target = [deck, secondDeck].find(({ id }) => url.pathname === `/gotham/api/v1/decks/${id}`);
		if (target) {
			if (req.method === "PUT") Object.assign(target, await req.json());
			return Response.json(target);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.addInitScript(() => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Airport", pk: "APT-1" }, { type: "Airport", pk: "APT-2" }, { type: "Airport", pk: "GONE" }]));
		});
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.getByText("Some objects could not be added to the deck.").waitFor();
		for (let i = 0; i < 100 && deck.slides.length < 4; i++) await Bun.sleep(50);
		expect(deck.slides.map((s) => s.title)).toEqual(["Overview", "Harbor airport", "Delta airfield", "Closing"]);
		expect(deck.slides[1]).toMatchObject({ kind: "object", object: { type: "Airport", pk: "APT-1", props: [["Name", "Harbor airport"], ["City", "Rotterdam"]] } });
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBe(JSON.stringify([{ type: "Airport", pk: "GONE" }]));
		objects.GONE = { __apiName: "Airport", __primaryKey: "GONE", name: "Recovered airport", city: "Leiden" };
		const switchDeck = async (title: string, id: string) => {
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.locator(".gx-sl-decks-menu").getByRole("menuitem", { name: title, exact: true }).click();
			await page.waitForURL(`**/slidesHomeApp?deck=${id}`);
		};
		const secondSave = page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && response.url().endsWith("/decks/deck-b"));
		await switchDeck(secondDeck.title, secondDeck.id);
		await secondSave;
		expect(secondDeck.slides.map((s) => s.title)).toEqual(["Regional overview", "Recovered airport"]);
		expect(await page.evaluate(() => localStorage.getItem("gotham.workspace"))).toBeNull();
		const requestsAfterConsumption = objectRequests;
		await switchDeck(deck.title, deck.id);
		await Bun.sleep(300);
		expect(objectRequests).toBe(requestsAfterConsumption);
		await page.reload();
		await page.locator("#gx-sl-f-title").waitFor();
		await Bun.sleep(300);
		expect(deck.slides).toHaveLength(4);
		const reorderedSave = page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && response.url().endsWith("/decks/deck-a") && response.request().postDataJSON()?.slides?.length === 5 && response.request().postDataJSON()?.slides?.[0]?.title === "Harbor airport");
		await page.evaluate(() => {
			const remove = Storage.prototype.removeItem;
			Storage.prototype.removeItem = function (key) {
				remove.call(this, key);
				if (key !== "gotham.workspace") return;
				queueMicrotask(() => {
					document.querySelector<HTMLElement>(".gx-sl-section")?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
				});
			};
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "Airport", pk: "APT-1" }]));
			window.dispatchEvent(new StorageEvent("storage", { key: "gotham.workspace" }));
		});
		await reorderedSave;
		expect(deck.slides.map((s) => s.title)).toEqual(["Harbor airport", "Overview", "Harbor airport", "Delta airfield", "Closing"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
