import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("submitting the open search again refreshes it without a duplicate history entry", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar-graph").waitFor();
		const search = page.getByRole("textbox", { name: "Search", exact: true });
		await search.fill("alpha");
		await search.press("Enter");
		await page.waitForURL(/objectExplorer\?q=alpha/);
		await page.locator(".gx-bar-explorer").waitFor();
		const length = await page.evaluate(() => history.length);
		await page.evaluate(() => {
			(window as unknown as { pops: number }).pops = 0;
			addEventListener("popstate", () => {
				(window as unknown as { pops: number }).pops++;
			});
		});
		await search.press("Enter");
		await page.waitForFunction(() => (window as unknown as { pops: number }).pops > 0);
		expect(await page.evaluate(() => history.length)).toBe(length);
		expect(page.url()).toContain("objectExplorer?q=alpha");
		await search.fill("beta");
		await search.press("Enter");
		await page.waitForURL(/objectExplorer\?q=beta/);
		expect(await page.evaluate(() => history.length)).toBe(length + 1);
		await page.goBack();
		await page.waitForURL(/objectExplorer\?q=alpha/);
		await page.goBack();
		await page.waitForURL(/workspace\/graph/);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
