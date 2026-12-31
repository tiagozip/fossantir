import { expect, test } from "bun:test";
import { chromium } from "playwright";

test.each([false, true])("retains linked-filter retry focus without stealing moved focus: %s", async (moveFocus) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs[0]?.text();
	const requested = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let reads = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards/case-board") return Response.json({ id: "case-board", name: "Case review", cards: [{ id: "case-1", title: "Permit review", type: "case", pk: "1", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] });
			if (path.endsWith("/objectTypes/case/outgoingLinkTypes")) {
				reads++;
				if (reads === 2) {
					requested.resolve();
					await release.promise;
				}
				return reads < 3 ? Response.json({}, { status: 503 }) : Response.json({ data: [] });
			}
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench?board=case-board`);
		await page.getByRole("button", { name: /Permit review/ }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Filter to linked objects", exact: true }).press("Enter", { timeout: 5000 });
		const retry = page.getByRole("button", { name: "Retry", exact: true });
		await retry.waitFor({ timeout: 5000 });
		await retry.press("Enter");
		await requested.promise;
		await page.getByRole("status", { name: "Loading linked objects" }).waitFor({ timeout: 5000 });
		const search = page.getByRole("textbox", { name: "Search cards" });
		if (moveFocus) await search.focus();
		release.resolve();
		await retry.waitFor({ timeout: 5000 });
		expect(await (moveFocus ? search : retry).evaluate((node) => node === document.activeElement)).toBe(true);
		if (moveFocus) return;
		await page.keyboard.press("Enter");
		await page.getByText("No linked cards", { exact: true }).waitFor({ timeout: 5000 });
		expect(reads).toBe(3);
		await page.getByRole("button", { name: "Clear linked filter" }).press("Enter");
		await page.getByRole("button", { name: /Permit review/ }).waitFor({ timeout: 5000 });
		expect(await search.evaluate((node) => node === document.activeElement)).toBe(true);
	} finally {
		release.resolve();
		await browser.close();
		await server.stop(true);
	}
});
