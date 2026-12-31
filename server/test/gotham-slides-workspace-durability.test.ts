import { expect, test } from "bun:test";
import { chromium } from "playwright";

const transfer = [{ type: "Airport", pk: "APT-1" }];

test("workspace transfers survive a rejected save and are not reimported while awaiting a retry", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }], revision: 0, updatedAt: "2026-01-01T00:00:00Z" };
	const other = { ...deck, id: "deck-b", title: "Regional briefing", slides: [{ id: "s2", kind: "text", title: "Regional overview", body: "" }] };
	const requests: { deckId: string; slides: typeof deck.slides }[] = [];
	let objectRequests = 0;
	const firstWrite = Promise.withResolvers<void>();
	const retryWrite = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck, other] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/api/v2/ontologies/fossantir/objects/Airport/APT-1") {
			objectRequests++;
			return Response.json({ __apiName: "Airport", __primaryKey: "APT-1", name: "Harbor airport" });
		}
		const target = [deck, other].find(({ id }) => path === `/gotham/api/v1/decks/${id}`);
		if (target) {
			if (req.method !== "PUT") return Response.json(target);
			const next = await req.json();
			requests.push({ deckId: target.id, slides: next.slides });
			if (target === deck && requests.length === 1) {
				await firstWrite.promise;
				deck.revision++;
			}
			if (target === deck && requests.length === 2) return new Response("temporarily unavailable", { status: 503 });
			if (target === deck && requests.length === 3) await retryWrite.promise;
			if (next.revision !== target.revision) return new Response("conflict", { status: 409 });
			Object.assign(target, next, { revision: target.revision + 1 });
			return Response.json(target);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.addInitScript((refs) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("gotham.workspace", JSON.stringify(refs));
		}, transfer);
		const queued = () => page.evaluate(() => localStorage.getItem("gotham.workspace"));
		const switchDeck = async (target: typeof deck) => {
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.locator(".gx-sl-decks-menu").getByRole("menuitem", { name: target.title, exact: true }).click();
			await page.waitForURL(`**/slidesHomeApp?deck=${target.id}`);
		};
		const nextWrite = () => page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith("/decks/deck-a"));
		const first = nextWrite();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await first;
		const retrySave = page.getByRole("button", { name: "Retry Save", exact: true });
		firstWrite.resolve();
		await retrySave.waitFor();
		expect(deck.slides.map(({ title }) => title)).toEqual(["Overview"]);
		expect(await queued()).toBe(JSON.stringify(transfer));
		await switchDeck(other);
		await switchDeck(deck);
		expect(await page.locator(".gx-sl-section").allTextContents()).toHaveLength(2);
		expect(objectRequests).toBe(1);
		const reloaded = nextWrite();
		await page.reload();
		const afterReload = await reloaded;
		await retrySave.waitFor();
		expect(await queued()).toBe(JSON.stringify(transfer));
		const retry = nextWrite();
		await retrySave.click();
		expect((await retry).postDataJSON().slides).toEqual(afterReload.postDataJSON().slides);
		await switchDeck(other);
		await switchDeck(deck);
		expect(await queued()).toBe(JSON.stringify(transfer));
		expect(objectRequests).toBe(2);
		const stored = page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && response.url().endsWith("/decks/deck-a"));
		retryWrite.resolve();
		await stored;
		await page.waitForFunction(() => localStorage.getItem("gotham.workspace") === null);
		expect(requests.map(({ deckId }) => deckId)).toEqual(["deck-a", "deck-a", "deck-a"]);
		expect(deck.slides).toHaveLength(2);
		expect(deck.slides[1]).toMatchObject({ kind: "object", object: { type: "Airport", pk: "APT-1" } });
		expect(other.slides).toHaveLength(1);
		await page.reload();
		await page.locator(".gx-sl-section").nth(1).waitFor();
		expect(objectRequests).toBe(2);
	} finally {
		firstWrite.resolve();
		retryWrite.resolve();
		await browser.close();
		server.stop(true);
	}
});
