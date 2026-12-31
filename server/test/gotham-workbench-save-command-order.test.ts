import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each(["new", "save"])("Workbench %s waits behind an older autosave", async (command) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const release = Promise.withResolvers<void>();
	const requested = Promise.withResolvers<void>();
	const writes: boolean[] = [];
	let stored = false;
	let creates = 0;
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (request.method === "PUT") {
			const data = await request.json();
			const index = writes.length;
			writes.push(data.cards[0].starred);
			if (index === 0) { requested.resolve(); await release.promise; }
			stored = data.cards[0].starred;
			return Response.json({ id: "board", ...data });
		}
		if (path === "/gotham/api/v1/boards" && request.method === "POST") { creates++; return Response.json({ id: "new-board", name: "Untitled board", cards: [] }); }
		if (path === "/gotham/api/v1/boards/board") return Response.json({ id: "board", name: "Case review", cards: [{ id: "case-1", title: "Permit review", type: "case", pk: "1", stage: "intake", priority: 1, checks: [], created: "2025-01-01", log: [] }] });
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("**/gotham/api/v1/boards/board", (route) => route.request().method() === "PUT" ? route.continue({ url: `${route.request().url()}?attempt=${crypto.randomUUID()}` }) : route.continue());
		await page.goto(`http://localhost:${server.port}/?board=board`);
		await page.getByRole("button", { name: /Permit review/ }).click();
		await page.getByRole("button", { name: "Star card", exact: true }).click();
		await requested.promise;
		await page.getByRole("button", { name: "Unstar card", exact: true }).click();
		await page.evaluate((detail) => dispatchEvent(new CustomEvent("gotham:command", { detail })), command);
		await page.waitForTimeout(100);
		expect(writes).toEqual([true]);
		expect(creates).toBe(0);
		release.resolve();
		for (let i = 0; i < 100 && writes.length < 2; i++) await page.waitForTimeout(20);
		expect(writes[1]).toBe(false);
		expect(stored).toBe(false);
		if (command === "new") {
			await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
			expect(creates).toBe(1);
		}
	} finally {
		release.resolve();
		await browser.close();
		await server.stop(true);
	}
});
