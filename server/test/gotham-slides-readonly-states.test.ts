import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("read-only slides offer no editing context menu or drop reordering", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/slides-editor.tsx`], target: "browser", define: { "process.env.NODE_ENV": '"production"' } });
	expect(build.success).toBe(true);
	const js = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const deck = { id: "deck-a", title: "Briefing", slides: [{ id: "s-a", kind: "text", title: "Slide A", body: "a" }, { id: "s-b", kind: "text", title: "Slide B", body: "b" }], updatedAt: "2026-01-01T00:00:00Z" };
	const writes: string[] = [];
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (request.method !== "GET") writes.push(`${request.method} ${path}`);
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [] });
		if (path === "/gotham/api/v1/decks") return Response.json({ data: [deck] });
		if (path === "/gotham/api/v1/decks/deck-a") return Response.json(deck);
		return new Response('<html><body><div id="root" data-public-token="tok"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/slidesHomeApp?deck=deck-a`);
		const section = page.locator(".gx-sl-section").first();
		await section.waitFor();
		expect(await page.getByRole("button", { name: "Decks", exact: true }).count()).toBe(0);
		await section.click({ button: "right" });
		await page.locator(".gx-sl-stage").click({ button: "right" });
		await Bun.sleep(400);
		expect(await page.getByRole("menuitem", { name: "Delete slide" }).count()).toBe(0);
		expect(await page.getByRole("menuitem", { name: "Duplicate slide" }).count()).toBe(0);
		await page.locator(".gx-sl-canvas").evaluate((canvas) => {
			const data = new DataTransfer();
			data.setData("text/uri-list", `${location.origin}/workspace/dossier?object=Airport/APT-1`);
			canvas.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
		});
		await Bun.sleep(400);
		expect(await page.locator(".gx-sl-section").count()).toBe(2);
		await section.focus();
		await page.keyboard.press("Alt+ArrowDown");
		await page.keyboard.press("Control+d");
		await page.keyboard.press("Delete");
		await Bun.sleep(400);
		expect(await page.locator(".gx-sl-section").count()).toBe(2);
		expect(await page.locator(".gx-sl-section").first().innerText()).toContain("Slide A");
		expect(writes).toEqual([]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
