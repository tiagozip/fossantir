import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Home scope and history revisits hide old search results while the fresh request is pending", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const types = ["inv_cases", "people"].map((apiName) => ({ apiName, displayName: apiName, primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }));
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: types });
		if (path.includes("/objects/")) return Response.json({ data: [{ __primaryKey: "1", name: "Example" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	let release = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=Example`);
		await page.locator(".gx-oe-hit").first().waitFor();
		let requests = 0;
		await page.route("**/objects/*?*", async (route) => { requests++; await held; await route.fulfill({ json: { data: [{ __primaryKey: "1", name: "Example" }], totalCount: "1" } }); });
		const scope = page.getByRole("button", { name: "Search scope" });
		await scope.click();
		await page.locator(".gx-oe-scope-menu").getByRole("menuitem", { name: /Other/ }).click();
		await page.locator(".gx-oe-scope-menu").waitFor({ state: "hidden" });
		await scope.click();
		await page.locator(".gx-oe-scope-menu").getByRole("menuitem", { name: "All", exact: true }).click();
		await page.locator(".gx-oe-scope-menu").waitFor({ state: "hidden" });
		expect(requests).toBeGreaterThan(0);
		expect(await page.locator(".gx-oe-hit").count()).toBe(0);
		expect(await page.getByText("Searching objects", { exact: true }).count()).toBe(1);
		release();
		await page.locator(".gx-oe-hit").first().waitFor();
		await page.unrouteAll();
		let releaseHistory = () => {};
		const historyHeld = new Promise<void>((resolve) => { releaseHistory = resolve; });
		await page.route("**/objects/*?*", async (route) => { await historyHeld; await route.fulfill({ json: { data: [], totalCount: "0" } }); });
		try {
			for (const query of ["Other", "Example"]) {
				await page.evaluate((q) => { history.pushState({}, "", `?q=${q}`); dispatchEvent(new PopStateEvent("popstate")); }, query);
				await page.waitForFunction((q) => document.querySelector<HTMLInputElement>('.gx-oe-input input')?.value === q, query);
			}
			expect(await page.locator(".gx-oe-hit").count()).toBe(0);
			expect(await page.getByText("Searching objects", { exact: true }).count()).toBe(1);
		} finally { releaseHistory(); }
	} finally { release(); await browser.close(); server.stop(true); }
}, 60_000);
