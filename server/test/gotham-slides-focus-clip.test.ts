import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("slides keyboard focus rings stay inside their scrolling panes", async () => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text()) + (await Bun.file(`${root}/web/gotham/slides.css`).text());
	const deck = { id: "deck-a", title: "Briefing", slides: Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, kind: "text", title: `Slide ${i}`, body: "x" })), updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		await page.locator("#gx-sl-f-title").waitFor();
		await page.getByRole("button", { name: "Thumbnails" }).click();
		for (const [selector, index] of [[".gx-sl-section", 0], [".gx-sl-thumb", 0], ["#gx-sl-f-title", 0], [".gx-sl-section", 29], [".gx-sl-thumb", 29]] as const) {
			const control = page.locator(selector).nth(index);
			await control.scrollIntoViewIfNeeded();
			await control.focus();
			await page.keyboard.press("Shift");
			const room = await control.evaluate((node) => {
				const style = getComputedStyle(node);
				const ring = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
				const box = node.getBoundingClientRect();
				let pane = node.parentElement;
				while (pane && !/(auto|scroll|hidden)/.test(getComputedStyle(pane).overflow)) pane = pane.parentElement;
				const clip = (pane ?? document.documentElement).getBoundingClientRect();
				return { visible: node.matches(":focus-visible") && style.outlineStyle !== "none", edges: [box.top - ring - clip.top, box.left - ring - clip.left, clip.right - box.right - ring, clip.bottom - box.bottom - ring] };
			});
			expect(room.visible).toBe(true);
			for (const edge of room.edges) expect(edge).toBeGreaterThanOrEqual(0);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
