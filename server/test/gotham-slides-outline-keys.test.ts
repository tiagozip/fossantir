import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { outlineAction } from "../../web/gotham/slides-order";

test("outline keyboard actions compute the right move, select, delete and duplicate", () => {
	expect(outlineAction("ArrowDown", 0, 3)).toEqual({ type: "select", to: 1 });
	expect(outlineAction("ArrowDown", 2, 3)).toEqual({ type: "select", to: 2 });
	expect(outlineAction("ArrowUp", 0, 3)).toEqual({ type: "select", to: 0 });
	expect(outlineAction("Home", 2, 3)).toEqual({ type: "select", to: 0 });
	expect(outlineAction("End", 0, 3)).toEqual({ type: "select", to: 2 });
	expect(outlineAction("ArrowDown", 1, 3, { alt: true })).toEqual({ type: "move", to: 2 });
	expect(outlineAction("ArrowUp", 0, 3, { alt: true })).toBeUndefined();
	expect(outlineAction("Delete", 1, 3)).toEqual({ type: "delete" });
	expect(outlineAction("d", 1, 3, { ctrl: true })).toEqual({ type: "duplicate" });
	expect(outlineAction("d", 1, 3, { meta: true })).toEqual({ type: "duplicate" });
	expect(outlineAction("x", 1, 3, { ctrl: true })).toBeUndefined();
	expect(outlineAction("d", 1, 3, { ctrl: true, shift: true })).toBeUndefined();
	expect(outlineAction("ArrowDown", 1, 3, { shift: true })).toBeUndefined();
	expect(outlineAction("a", 1, 3)).toBeUndefined();
});

test("outline and thumbnail rows move, delete and duplicate from the keyboard", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = {
		id: "deck-a",
		title: "Harbor briefing",
		slides: [
			{ id: "s1", kind: "text", title: "Overview", body: "First" },
			{ id: "s2", kind: "text", title: "Analysis", body: "Second" },
			{ id: "s3", kind: "text", title: "Closing", body: "Third" },
		] as Record<string, unknown>[],
		updatedAt: "2026-01-01T00:00:00Z",
	};
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") Object.assign(deck, await req.json());
			return Response.json(deck);
		}
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		const titles = async (expected: string[]) => {
			for (let i = 0; i < 100 && JSON.stringify(deck.slides.map((s) => s.title)) !== JSON.stringify(expected); i++) await Bun.sleep(50);
			expect(deck.slides.map((s) => s.title)).toEqual(expected);
		};

		await page.locator(".gx-sl-section").first().focus();
		await page.keyboard.press("ArrowDown");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Analysis");
		expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Analysis");

		await page.keyboard.press("Alt+ArrowDown");
		await titles(["Overview", "Closing", "Analysis"]);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Analysis");

		await page.keyboard.press("Control+d");
		await titles(["Overview", "Closing", "Analysis", "Analysis"]);
		expect(deck.slides[2].id).not.toBe(deck.slides[3].id);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Analysis");

		await page.keyboard.press("Delete");
		await titles(["Overview", "Closing", "Analysis"]);

		await page.getByRole("button", { name: "Thumbnails" }).click();
		await page.locator(".gx-sl-thumb").first().focus();
		await page.keyboard.press("End");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Analysis");
		await page.keyboard.press("Alt+ArrowUp");
		await titles(["Overview", "Analysis", "Closing"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
