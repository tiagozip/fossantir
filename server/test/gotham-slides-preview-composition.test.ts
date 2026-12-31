import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Slides preview preserves composition before applying scroll shortcuts", async () => {
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(built.success).toBe(true);
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const deck = { id: "preview-deck", title: "Harbor briefing", slides: Array.from({ length: 8 }, (_, index) => ({ id: `s${index}`, kind: "text", title: `Section ${index + 1}`, body: "Notes" })) };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/preview-deck") return Response.json(deck);
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 676 } });
		await page.goto(`http://localhost:${server.port}/?deck=preview-deck`);
		const preview = page.getByRole("region", { name: "Slide preview" });
		await preview.focus();
		expect(await preview.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		const ignored = await preview.evaluate((element) => [
			{ key: "ArrowDown", isComposing: true },
			{ key: "PageDown", keyCode: 229 },
			{ key: "End", isComposing: true },
		].map((init) => {
			element.scrollTop = 0;
			const allowed = element.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
			return { allowed, scrollTop: element.scrollTop };
		}));
		expect(ignored).toEqual(Array.from({ length: 3 }, () => ({ allowed: true, scrollTop: 0 })));
		await page.keyboard.press("PageDown");
		expect(await preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		await page.keyboard.press("Home");
		expect(await preview.evaluate((element) => element.scrollTop)).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
