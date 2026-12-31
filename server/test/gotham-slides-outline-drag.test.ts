import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("outline rows reorder by drag and ignore foreign drags", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = await build.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: ["Overview", "Supplies", "Next steps"].map((title, i) => ({ id: `s${i}`, kind: "text", title, body: "Briefing notes" })), updatedAt: "2026-01-01T00:00:00Z" };
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch: async (req) => {
		const path = new URL(req.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks/deck-a") {
			if (req.method === "PUT") { writes++; Object.assign(deck, await req.json()); }
			return Response.json(deck);
		}
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		await page.goto(`http://127.0.0.1:${server.port}/?deck=deck-a`);
		const rows = page.locator(".gx-sl-sections .gx-sl-section");
		await rows.first().waitFor();
		expect(await rows.first().getAttribute("draggable")).toBe("true");
		const foreign = await page.evaluateHandle(() => {
			const transfer = new DataTransfer();
			transfer.setData("text/plain", "0");
			return transfer;
		});
		await rows.nth(2).dispatchEvent("drop", { dataTransfer: foreign });
		expect(writes).toBe(0);
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Overview", "Supplies", "Next steps"]);
		await rows.nth(0).dragTo(rows.nth(2));
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Supplies", "Next steps", "Overview"]);
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Overview");
		expect(await rows.nth(2).getAttribute("aria-pressed")).toBe("true");
		await rows.nth(2).dragTo(rows.nth(0));
		await page.waitForFunction(() => document.querySelectorAll(".gx-sl-section-name")[0]?.textContent === "Overview");
		expect(await page.locator("#gx-sl-f-title").inputValue()).toBe("Overview");
		await page.waitForFunction(() => document.querySelector(".gx-sl-status")?.textContent?.startsWith("Saved at"));
		expect(deck.slides.map((slide) => slide.title)).toEqual(["Overview", "Supplies", "Next steps"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
