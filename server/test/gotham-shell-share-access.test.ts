import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("share access shows loading and retry rather than silently claiming no grants", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	let requests = 0;
	const first = Promise.withResolvers<void>();
	const second = Promise.withResolvers<void>();
	const next = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/public-links/detail-graph") return Response.json({ allowed: true, canManage: true, link: null });
			if (path === "/gotham/api/v1/graphs/detail-graph") return Response.json({ id: "detail-graph", title: "Detail review", nodes: [], edges: [] });
			if (path === "/compass/api/resources/detail-graph") return Response.json({ rid: "detail-graph", name: "Detail review", type: "otgraph-otgraph", namedAncestors: [] });
			if (path === "/compass/api/roles") {
				requests++;
				if (requests <= 2) {
					await (requests === 1 ? first.promise : second.promise);
					return new Response("Unavailable", { status: 503 });
				}
				await next.promise;
				return Response.json({ resourceRolesResultMap: { "detail-graph": { grants: [{ role: "compass:view", principal: { type: "EVERYONE" } }] } } });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		const share = page.getByRole("button", { name: "Share", exact: true });
		await share.waitFor();
		await share.click();
		const menu = page.locator(".gx-share-list-frame");
		await menu.getByRole("menuitem", { name: "Loading access" }).waitFor();
		expect(await menu.locator(".bp6-spinner").count()).toBe(1);
		first.resolve();
		const retry = menu.getByRole("menuitem", { name: /Could not load access/ });
		await retry.waitFor();
		expect(await menu.getByRole("menuitem", { name: "Loading access" }).count()).toBe(0);
		await retry.focus();
		await page.keyboard.press("Enter");
		await menu.getByRole("menuitem", { name: "Loading access" }).waitFor();
		expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
		expect(requests).toBe(2);
		second.resolve();
		await retry.waitFor();
		expect(await retry.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Enter");
		await menu.getByRole("menuitem", { name: "Loading access" }).waitFor();
		expect(requests).toBe(3);
		next.resolve();
		const everyone = menu.getByRole("menuitem", { name: /Everyone/ });
		await everyone.waitFor();
		expect(await everyone.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await share.innerText()).toBe("Share 1");
		expect(await retry.count()).toBe(0);
		const visibility = page.getByLabel("Anyone with the link can view");
		const expires = page.getByLabel("Link expires after");
		await page.keyboard.press("Tab");
		expect(await visibility.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await expires.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Shift+Tab");
		expect(await visibility.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Shift+Tab");
		expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await menu.waitFor({ state: "detached" });
		expect(await page.getByRole("textbox", { name: "Search", exact: true }).evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		first.resolve();
		second.resolve();
		next.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
