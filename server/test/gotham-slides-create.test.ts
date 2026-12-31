import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("failed new deck creation stays empty and retries", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	let creates = 0;
	const pendingSecond = Promise.withResolvers<void>();
	const releaseSecond = Promise.withResolvers<void>();
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/decks") {
			if (req.method === "POST") {
				creates += 1;
				if (creates === 1) return new Response("unavailable", { status: 503 });
				pendingSecond.resolve();
				await releaseSecond.promise;
				return Response.json({ id: "deck-created", title: "Untitled briefing", slides: [{ id: "s1", kind: "text", title: "Title", body: "" }], updatedAt: "2026-01-01T00:00:00Z" });
			}
			return Response.json({ data: [] });
		}
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/slidesHomeApp`);
		const newDeck = page.getByRole("button", { name: "New deck" });
		await newDeck.focus();
		await newDeck.press("Enter");
		await page.getByRole("alert").waitFor();
		expect(await newDeck.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await page.getByText("No decks yet").count()).toBe(1);
		expect(new URL(page.url()).searchParams.has("deck")).toBe(false);
		await newDeck.press("Enter");
		await pendingSecond.promise;
		expect(await newDeck.getAttribute("aria-busy")).toBe("true");
		await page.getByRole("status").filter({ hasText: "Creating deck" }).waitFor();
		await newDeck.click();
		expect(creates).toBe(2);
		releaseSecond.resolve();
		await page.locator("#gx-sl-f-title").waitFor();
		expect(await page.getByRole("status").filter({ hasText: "Creating deck" }).count()).toBe(0);
		expect(new URL(page.url()).searchParams.get("deck")).toBe("deck-created");
		expect(creates).toBe(2);
	} finally {
		releaseSecond.resolve();
		await browser.close();
		server.stop(true);
	}
});
