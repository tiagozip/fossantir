import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("a late Share save cannot replace the active deck's copied link", async () => {
	const build = await Bun.build({
		entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`],
		target: "browser",
		define: { "process.env.NODE_ENV": '"production"' },
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const decks = [
		{ id: "deck-a", title: "Harbor briefing", slides: [], updatedAt: "2026-01-01T00:00:00Z" },
		{ id: "deck-b", title: "Airport briefing", slides: [], updatedAt: "2026-01-01T00:00:00Z" },
	];
	const holdA = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (req) => {
			const path = new URL(req.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/decks") return Response.json({ data: decks });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			const deck = decks.find(({ id }) => path === `/gotham/api/v1/decks/${id}`);
			if (deck) {
				if (deck.id === "deck-a" && req.method === "PUT") await holdA.promise;
				return Response.json(deck);
			}
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', {
				headers: { "content-type": "text/html" },
			});
		},
	});
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
		const page = await context.newPage();
		const origin = `http://127.0.0.1:${server.port}`;
		const link = (id: string) => `${origin}/workspace/slidesHomeApp?deck=${id}`;
		const share = page.getByRole("button", { name: "Share", exact: true });
		const copied = page.getByText("Link copied.", { exact: true });
		const readClipboard = () => page.evaluate(() => navigator.clipboard.readText());
		const openDeck = async (name: string) => {
			await page.getByRole("button", { name: "Decks", exact: true }).click();
			await page.getByRole("menuitem", { name, exact: true }).click();
		};
		await page.goto(link("deck-a"));
		const savingA = page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith("/decks/deck-a"));
		await share.click();
		const requestA = await savingA;
		await openDeck("Airport briefing");
		await share.click();
		await copied.waitFor();
		expect(await readClipboard()).toBe(link("deck-b"));

		holdA.resolve();
		expect((await requestA.response())?.status()).toBe(200);
		expect(await copied.isVisible()).toBe(true);
		await openDeck("Harbor briefing");
		await page.getByText(/^Saved at /).waitFor();
		expect(await readClipboard()).toBe(link("deck-b"));
	} finally {
		holdA.resolve();
		await browser.close();
		server.stop(true);
	}
});
