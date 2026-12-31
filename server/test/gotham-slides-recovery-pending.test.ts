import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a pending recovery copy does not discard newer edits or switch away from another deck", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const initial = { id: "shared", title: "Community plan", revision: 0, slides: [{ id: "garden", kind: "text", title: "Garden", body: "Original plan", template: { relatedMaps: [], values: { season: "spring" } } }], updatedAt: "2026-01-01T00:00:00Z" };
	const decks = [initial, { ...initial, id: "other", title: "Library plan" }];
	let copyStarted = Promise.withResolvers<void>();
	let releaseCopy = Promise.withResolvers<void>();
	let posts = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") {
			if (req.method === "POST") {
				posts++;
				const body = await req.json();
				const copy = { ...initial, ...body, id: `copy-${posts}` };
				copyStarted.resolve();
				await releaseCopy.promise;
				decks.push(copy);
				return Response.json(copy);
			}
			return Response.json({ data: decks });
		}
		const deck = decks.find((entry) => path === `/gotham/api/v1/decks/${entry.id}`);
		if (deck) return req.method === "PUT" ? Response.json({ errorName: "Gotham:DeckRevisionConflict" }, { status: 409 }) : Response.json(deck);
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/?deck=shared`);
		await page.locator("#gx-sl-f-body").fill("Plant tomatoes");
		const recover = page.getByRole("button", { name: "Save my draft as a new deck", exact: true });
		await recover.waitFor();
		expect(await page.getByRole("alert").filter({ hasText: "The shared deck changed" }).innerText()).toContain("before closing or reloading this tab");
		await recover.click();
		await copyStarted.promise;
		await page.locator("#gx-sl-f-body").fill("Plant tomatoes and beans");
		releaseCopy.resolve();
		await page.getByText("Draft copy saved. Newer edits remain here; save another copy to keep them.", { exact: true }).waitFor();
		expect(new URL(page.url()).searchParams.get("deck")).toBe("shared");
		expect(await page.locator("#gx-sl-f-body").inputValue()).toBe("Plant tomatoes and beans");
		expect(decks.find((deck) => deck.id === "copy-1")?.slides[0].body).toBe("Plant tomatoes");
		expect(decks.find((deck) => deck.id === "copy-1")?.slides[0].template).toEqual(initial.slides[0].template);
		copyStarted = Promise.withResolvers<void>();
		releaseCopy = Promise.withResolvers<void>();
		await recover.click();
		await copyStarted.promise;
		await page.getByRole("button", { name: "Decks", exact: true }).click();
		await page.getByRole("menuitem", { name: "Library plan", exact: true }).click();
		const copied = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/gotham/api/v1/decks"));
		releaseCopy.resolve();
		await copied;
		expect(new URL(page.url()).searchParams.get("deck")).toBe("other");
		expect(await page.locator("#gx-sl-f-body").inputValue()).toBe("Original plan");
		expect(decks.find((deck) => deck.id === "copy-2")?.slides[0].body).toBe("Plant tomatoes and beans");
		expect(initial.slides[0].body).toBe("Original plan");
		expect(posts).toBe(2);
	} finally {
		releaseCopy.resolve();
		await browser.close();
		server.stop(true);
	}
});
