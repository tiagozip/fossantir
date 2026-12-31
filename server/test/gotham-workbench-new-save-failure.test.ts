import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("New board retains the current board when saving it fails", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const card = { id: "case", title: "Library access", type: "case", pk: "case", stage: "intake", priority: 1, created: "2025-01-01", checks: [false, false, false, false], assignee: "", log: [] };
	let fail = true;
	let creates = 0;
	let stored = { name: "Cases", cards: [card] };
	const server = Bun.serve({ port: 0, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
		if (path === "/gotham/api/v1/boards" && request.method === "POST") {
			creates++;
			return Response.json({ id: "new", name: "Untitled board", cards: [] });
		}
		if (path === "/gotham/api/v1/boards/one") {
			if (request.method === "PUT") {
				if (fail) return new Response("unavailable", { status: 503 });
				stored = await request.json() as typeof stored;
			}
			return Response.json({ id: "one", ...stored });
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
		await page.getByRole("button", { name: "Star card" }).click();
		const create = () => page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await create();
		await page.getByRole("button", { name: "Retry saving board" }).waitFor({ timeout: 5000 });
		expect(creates).toBe(0);
		expect(new URL(page.url()).searchParams.get("board")).toBe("one");
		expect(await page.getByRole("button", { name: "Unstar card" }).count()).toBe(1);
		fail = false;
		await page.getByRole("button", { name: "Retry saving board" }).click();
		await page.getByRole("button", { name: "Retry saving board" }).waitFor({ state: "detached", timeout: 5000 });
		await create();
		await page.getByText("No cards", { exact: true }).waitFor({ timeout: 5000 });
		expect(creates).toBe(1);
		expect(stored.cards[0]).toHaveProperty("starred", true);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
