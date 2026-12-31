import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("New board does not discard an edit made while its save is pending", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let creates = 0;
	let writes = 0;
	const card = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards" && request.method === "POST") { creates++; return Response.json({ id: "new", name: "Untitled board", cards: [] }); }
		if (path === "/gotham/api/v1/boards/one") {
			if (request.method === "PUT") {
				const data = await request.json();
				if (++writes === 1) { requested.resolve(); await release.promise; }
				return Response.json({ id: "one", ...data });
			}
			return Response.json({ id: "one", name: "Cases", cards: [card] });
		}
		if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
		if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/?board=one`);
		await page.getByRole("button", { name: /Library access/ }).click();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await requested.promise;
		await page.getByRole("button", { name: "Star card" }).click();
		release.resolve();
		await page.waitForTimeout(1500);
		expect(creates).toBe(0);
		expect(new URL(page.url()).searchParams.get("board")).toBe("one");
		expect(await page.getByRole("button", { name: "Unstar card" }).count()).toBe(1);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);
