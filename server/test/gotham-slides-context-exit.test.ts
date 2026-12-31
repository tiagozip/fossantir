import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { pauseSoon } from "./clock-pause";

test("Escape prevents a dismissed slide context command from activating", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const deck = { id: "deck-a", title: "Harbor briefing", slides: ["Overview", "Review"].map((title, index) => ({ id: `s${index}`, kind: "text", title, body: "Notes" })) };
	let writes = 0;
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (request.method === "PUT") writes++;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.clock.install();
		await page.goto(`http://localhost:${server.port}/?deck=deck-a`);
		const row = page.locator(".gx-sl-section").first();
		await row.click({ button: "right" });
		const duplicate = page.getByRole("menuitem", { name: "Duplicate slide", exact: true });
		await duplicate.waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Duplicate slide"));
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		expect(await page.locator(".gx-sl-section").count()).toBe(2);
		expect(writes).toBe(0);
		expect(await row.getAttribute("aria-pressed")).toBe("true");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
