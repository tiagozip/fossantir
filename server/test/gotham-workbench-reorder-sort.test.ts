import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("reordering from title sort preserves the visible order of other cards", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const blueprint = await Bun.file(`${import.meta.dir}/../../node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const css = await Bun.file(`${import.meta.dir}/../../web/gotham/gotham.css`).text();
	const cards = ["Alpha", "Bravo", "Charlie", "Delta", "Echo"].map((title, index) => ({ id: String(index), title, type: "case", pk: String(index), stage: "intake", priority: 1, created: `2025-01-0${index + 1}`, checks: [false, false, false, false], assignee: "", log: [] }));
	let stored: { cardOrder?: string[]; cards: typeof cards } = { cards: cards.slice(0, 3) };
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(blueprint + css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/boards/one") {
				if (request.method === "PUT") stored = await request.json() as typeof stored;
				return Response.json({ id: "one", name: "Cases", ...stored });
			}
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=one`);
		await page.getByRole("button", { name: "Time created", exact: true }).click();
		await page.getByRole("menuitem", { name: "Title", exact: true }).click();
		const names = page.locator(".gx-wb-card .gx-wb-name");
		expect(await names.allInnerTexts()).toEqual(["Alpha", "Bravo", "Charlie"]);
		await page.locator(".gx-wb-card", { hasText: "Alpha" }).dragTo(page.locator(".gx-wb-card", { hasText: "Bravo" }), { targetPosition: { x: 30, y: 60 } });
		await page.waitForTimeout(600);
		expect(await names.allInnerTexts()).toEqual(["Bravo", "Alpha", "Charlie"]);
		expect(stored.cardOrder).toEqual(["1", "0", "2"]);
		await page.reload();
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await names.allInnerTexts()).toEqual(["Bravo", "Alpha", "Charlie"]);
		await page.getByRole("button", { name: "Reverse sort", exact: true }).click();
		expect(await names.allInnerTexts()).toEqual(["Charlie", "Alpha", "Bravo"]);
		await page.locator(".gx-wb-card", { hasText: "Charlie" }).dragTo(page.locator(".gx-wb-card", { hasText: "Alpha" }), { targetPosition: { x: 30, y: 60 } });
		await page.waitForTimeout(600);
		expect(await names.allInnerTexts()).toEqual(["Alpha", "Charlie", "Bravo"]);
		expect(stored.cardOrder).toEqual(["0", "2", "1"]);
		await page.reload();
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await names.allInnerTexts()).toEqual(["Alpha", "Charlie", "Bravo"]);
		stored.cards.push(...cards.slice(3));
		await page.reload();
		await page.locator(".gx-wb-card").first().waitFor();
		expect(await names.allInnerTexts()).toEqual(["Alpha", "Charlie", "Bravo", "Delta", "Echo"]);
		await page.getByRole("button", { name: "Reverse sort", exact: true }).click();
		expect(await names.allInnerTexts()).toEqual(["Echo", "Delta", "Bravo", "Charlie", "Alpha"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
