import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("recent activity reports partial failures and recovers on retry", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	let graphRequests = 0;
	let failing = true;
	const retryGate = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/graphs") {
				graphRequests++;
				if (failing) return new Response("Unavailable", { status: 503 });
				await retryGate.promise;
				return Response.json({ data: [{ id: "g1", title: "Recovered graph", updatedAt: "2026-11-30T12:00:00Z" }] });
			}
			if (path === "/gotham/api/v1/boards") return Response.json({ data: [{ id: "b1", name: "Available board", updatedAt: "2026-11-30T11:00:00Z" }] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.goto(`${server.url}workspace/graph`);
		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		const menu = page.locator(".gx-recent-list-frame");
		await menu.getByRole("menuitem", { name: /Some recent items could not load/ }).waitFor();
		expect(await menu.getByRole("menuitem", { name: /Available board/ }).count()).toBe(1);
		const initialRequests = graphRequests;
		failing = false;
		const retried = page.waitForRequest("**/gotham/api/v1/graphs");
		await menu.getByRole("menuitem", { name: /Some recent items could not load/ }).click();
		await menu.getByRole("menuitem", { name: "Loading recent items" }).waitFor();
		expect(await menu.evaluate((node) => document.activeElement === node)).toBe(true);
		await retried;
		retryGate.resolve();
		const recovered = menu.getByRole("menuitem", { name: /Recovered graph/ });
		await recovered.waitFor();
		expect(await recovered.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(graphRequests).toBe(initialRequests + 1);
		expect(await menu.getByRole("menuitem", { name: /could not load/i }).count()).toBe(0);
	} finally {
		retryGate.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
