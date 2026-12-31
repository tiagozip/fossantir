import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Back to bare Workbench retries its canceled initial board list", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/workbench-states.tsx`], target: "browser" });
	const script = await build.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let lists = 0;
	const board = { id: "one", name: "Case review", cards: [{ id: "case-1", title: "Permit review", type: "case", pk: "1", stage: "intake", priority: 1, created: "2025-01-01", checks: [], log: [] }] };
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/boards") {
				lists++;
				if (lists === 1) { started.resolve(); await release.promise; }
				return Response.json({ data: [board] });
			}
			if (path === "/gotham/api/v1/boards/broken") return new Response("unavailable", { status: 503 });
			if (path === "/gotham/api/v1/boards/one") return Response.json(board);
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "case", displayName: "Case", properties: {} }] });
			if (path === "/gotham/api/settings") return Response.json({ defaults: { workbenchStages: [] } });
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://localhost:${server.port}/workspace/targetWorkbench`);
		await started.promise;
		await page.evaluate(() => { history.pushState(null, "", "?board=broken"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.getByText("Could not load board", { exact: true }).waitFor();
		release.resolve();
		await page.waitForLoadState("networkidle");
		await page.goBack();
		await page.getByRole("button", { name: /Permit review/ }).waitFor();
		expect(lists).toBe(2);
		expect(new URL(page.url()).searchParams.get("board")).toBe("one");
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
