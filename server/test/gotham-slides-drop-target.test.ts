import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("object drops use the hit preview frame without changing selection", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = {
		id: "deck-a",
		title: "Briefing",
		slides: ["Overview", "Details", "Closing"].map((title, index) => ({ id: `s${index}`, kind: "text", title, body: "" })),
		updatedAt: "2026-01-01T00:00:00Z",
	};
	const lookups: string[] = [];
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path.startsWith("/api/v2/ontologies/fossantir/objects/Airport/")) {
			const pk = path.split("/").at(-1) ?? "";
			lookups.push(pk);
			if (pk === "Pending") {
				requested.resolve();
				await release.promise;
			}
			return Response.json({ __apiName: "Airport", __primaryKey: pk, name: pk });
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const closing = page.locator(".gx-sl-section", { hasText: "Closing" });
		await closing.click();
		const title = page.locator("#gx-sl-f-title");
		expect(await title.inputValue()).toBe("Closing");
		const overview = page.locator(".gx-sl-frame h2", { hasText: "Overview" });
		const stage = page.locator(".gx-sl-stage");
		const drop = (target: typeof stage, uri: string | null, outline = false) => target.evaluate((node, { uri, outline }) => {
			const data = new DataTransfer();
			const source = outline ? document.querySelector(".gx-sl-section") : null;
			source?.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: data }));
			if (uri) data.setData("text/uri-list", uri);
			else data.setData("text/plain", "foreign drag");
			const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data });
			const event = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data });
			node.dispatchEvent(over);
			node.dispatchEvent(event);
			source?.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: data }));
			return { over: over.defaultPrevented, drop: event.defaultPrevented };
		}, { uri, outline });
		const saved = () => page.waitForResponse((response) => response.ok() && response.request().method() === "PUT" && response.url().endsWith("/decks/deck-a"));

		await overview.scrollIntoViewIfNeeded();
		const inserted = saved();
		expect(await drop(overview, "/workspace/dossier?object=Airport/Target")).toEqual({ over: true, drop: true });
		await inserted;
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Overview", "Target", "Details", "Closing"]);
		expect(deck.slides[1]).toMatchObject({ kind: "object", object: { type: "Airport", pk: "Target" } });
		expect(await title.inputValue()).toBe("Closing");
		expect(await closing.getAttribute("aria-pressed")).toBe("true");

		expect(await drop(overview, "https://elsewhere.test/workspace/dossier?object=Airport/Foreign")).toEqual({ over: true, drop: true });
		expect(await drop(overview, null)).toEqual({ over: false, drop: false });
		expect(await drop(overview, null, true)).toEqual({ over: false, drop: false });
		expect(await drop(overview, "/workspace/dossier?object=Airport/Outline", true)).toEqual({ over: true, drop: true });
		await page.locator(".gx-sl-section", { hasText: "Details" }).click();
		const background = saved();
		expect(await drop(stage, "/workspace/dossier?object=Airport/Background")).toEqual({ over: true, drop: true });
		await background;
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Overview", "Target", "Details", "Background", "Closing"]);
		expect(await title.inputValue()).toBe("Background");

		const pending = saved();
		await drop(overview, "/workspace/dossier?object=Airport/Pending");
		await requested.promise;
		const overviewRow = page.locator(".gx-sl-section", { hasText: "Overview" });
		await overviewRow.click();
		expect(await title.inputValue()).toBe("Overview");
		release.resolve();
		await pending;
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Overview", "Pending", "Target", "Details", "Background", "Closing"]);
		expect(await title.inputValue()).toBe("Overview");
		expect(await overviewRow.getAttribute("aria-pressed")).toBe("true");
		expect(lookups).toEqual(["Target", "Background", "Pending"]);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
