import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { droppedObjectRef } from "../../web/gotham/slides-drop";

test("dropped dossier object links resolve to an object reference", () => {
	const origin = "http://localhost:5173";
	expect(droppedObjectRef(`${origin}/workspace/dossier?object=Airport/APT%2F1`, origin)).toEqual({ type: "Airport", pk: "APT/1" });
	expect(droppedObjectRef(`# comment\n${origin}/workspace/dossier?object=Airport/APT-1`, origin)).toEqual({ type: "Airport", pk: "APT-1" });
	expect(droppedObjectRef("https://elsewhere.test/workspace/dossier?object=Airport/APT-1", origin)).toBeUndefined();
	expect(droppedObjectRef(`${origin}/workspace/browser?document=abc`, origin)).toBeUndefined();
	expect(droppedObjectRef(`${origin}/workspace/dossier?object=Airport/`, origin)).toBeUndefined();
	expect(droppedObjectRef(`${origin}/workspace/dossier?object=/APT`, origin)).toBeUndefined();
	expect(droppedObjectRef("", origin)).toBeUndefined();
});

test("dropping an object link on the preview inserts an object slide after the current one", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: [{ id: "s1", kind: "text", title: "Overview", body: "" }, { id: "s2", kind: "text", title: "Closing", body: "" }] as Record<string, unknown>[], updatedAt: "2026-01-01T00:00:00Z" };
	const other = { ...deck, id: "deck-b", title: "Station briefing", slides: [{ id: "s1", kind: "text", title: "Station", body: "" }] };
	let objectFails = true;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck, other] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Airport", displayName: "Airport", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, city: { displayName: "City", dataType: { type: "string" } } } }] });
		if (path === "/api/v2/ontologies/fossantir/objects/Airport/APT-1") {
			if (objectFails) return new Response("unavailable", { status: 503 });
			return Response.json({ __apiName: "Airport", __primaryKey: "APT-1", name: "Harbor airport", city: "Rotterdam" });
		}
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		if (path === "/gotham/api/v1/decks/deck-b") {
			if (req.method === "PUT") Object.assign(other, await req.json());
			return Response.json(other);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const drop = (uri: string) => page.evaluate((link) => {
			const target = document.querySelector(".gx-sl-stage");
			const data = new DataTransfer();
			data.setData("text/uri-list", link);
			const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data });
			target?.dispatchEvent(over);
			const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data });
			target?.dispatchEvent(event);
			return { over: over.defaultPrevented, drop: event.defaultPrevented };
		}, uri);
		const origin = `http://127.0.0.1:${server.port}`;
		expect(await drop(`${origin}/workspace/browser?document=x`)).toEqual({ over: true, drop: true });
		expect(await drop("https://elsewhere.test/briefing")).toEqual({ over: true, drop: true });
		await Bun.sleep(100);
		expect(deck.slides).toHaveLength(2);
		await drop(`${origin}/workspace/dossier?object=Airport/APT-1`);
		await page.getByText("Could not add the dropped object. Try again.").waitFor();
		expect(deck.slides).toHaveLength(2);
		objectFails = false;
		const pending = Promise.withResolvers<void>();
		const holdLookup = (gate: Promise<void>) => page.route("**/objects/Airport/APT-1", async (route) => {
			await gate;
			await route.continue();
		}, { times: 1 });
		await holdLookup(pending.promise);
		await drop(`${origin}/workspace/dossier?object=Airport/APT-1`);
		await page.locator(".gx-sl-section", { hasText: "Closing" }).click();
		await page.locator("#gx-sl-f-body").fill("Keep this edit");
		pending.resolve();
		await page.locator(".gx-sl-section", { hasText: "Harbor airport" }).waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides.map((s) => s.title)).toEqual(["Overview", "Harbor airport", "Closing"]);
		expect(deck.slides[1]).toMatchObject({ kind: "object", object: { type: "Airport", pk: "APT-1", props: [["Name", "Harbor airport"], ["City", "Rotterdam"]] } });
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Closing");
		expect(deck.slides[2].body).toBe("Keep this edit");

		const removed = Promise.withResolvers<void>();
		await holdLookup(removed.promise);
		await drop(`${origin}/workspace/dossier?object=Airport/APT-1`);
		const deletion = page.waitForResponse((response) => response.request().method() === "PUT");
		await page.getByRole("button", { name: "Delete slide", exact: true }).click();
		await deletion;
		removed.resolve();
		await page.getByText("The slide you dropped onto was removed.").waitFor();
		expect(deck.slides.map((s) => s.title)).toEqual(["Overview", "Harbor airport"]);

		await drop(`${origin}/workspace/dossier?object=Airport/APT-1`);
		await page.waitForFunction(() => document.querySelectorAll(".gx-sl-section").length === 3 && document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Harbor airport");
		expect(deck.slides.map((s) => s.title)).toEqual(["Overview", "Harbor airport", "Harbor airport"]);

		for (const fails of [true, false]) {
			objectFails = fails;
			const switched = Promise.withResolvers<void>();
			await holdLookup(switched.promise);
			const response = page.waitForResponse((result) => result.url().endsWith("/objects/Airport/APT-1"));
			await drop(`${origin}/workspace/dossier?object=Airport/APT-1`);
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.getByRole("menuitem", { name: "Station briefing" }).click();
			await page.waitForFunction(() => (document.querySelector("#gx-sl-f-title") as HTMLInputElement)?.value === "Station");
			switched.resolve();
			const completed = await response;
			await completed.finished();
			await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			expect(completed.status()).toBe(fails ? 503 : 200);
			expect(await page.getByText("Could not add the dropped object. Try again.").count()).toBe(0);
			expect(await page.locator(".gx-sl-section").count()).toBe(1);
			expect(other.slides.map((s) => s.title)).toEqual(["Station"]);
			expect(deck.slides).toHaveLength(3);
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.getByRole("menuitem", { name: "Harbor briefing" }).click();
			await page.locator(".gx-sl-section", { hasText: "Overview" }).waitFor();
		}

		await page.evaluate(() => {
			const original = window.fetch;
			const gates = new Map<string, () => void>();
			(window as typeof window & { releaseDrops?: () => void }).releaseDrops = () => {
				for (const release of gates.values()) release();
			};
			window.fetch = (input, init) => {
				const url = String(input);
				if (url.endsWith("/Airport/APT-2") || url.endsWith("/Airport/APT-3")) {
					const pk = url.split("/").pop() ?? "";
					return new Promise((resolve) => gates.set(pk, () => resolve(Response.json({ __apiName: "Airport", __primaryKey: pk, name: pk === "APT-2" ? "North airport" : "South airport" }))));
				}
				return original(input, init);
			};
		});
		await page.locator(".gx-sl-section", { hasText: "Overview" }).click();
		await drop(`${origin}/workspace/dossier?object=Airport/APT-2`);
		await drop(`${origin}/workspace/dossier?object=Airport/APT-3`);
		const bothSaved = page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && response.url().endsWith("/decks/deck-a") && response.request().postDataJSON()?.slides?.length === 5);
		await page.evaluate(() => (window as typeof window & { releaseDrops?: () => void }).releaseDrops?.());
		await bothSaved;
		expect(deck.slides.map((s) => s.title)).toEqual(["Overview", "South airport", "North airport", "Harbor airport", "Harbor airport"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
