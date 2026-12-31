import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("recent activity dot survives a failed refresh instead of marking activity seen", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let failRecent = false;
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/v1/")) {
				if (failRecent) return new Response("Unavailable", { status: 503 });
				return Response.json({ data: path.endsWith("/boards") ? [{ id: "b1", name: "Fresh board", updatedAt: "2099-01-01T00:00:00.000Z" }] : [] });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.clock.install();
		await page.goto(`${server.url}workspace/graph`);
		const dot = page.locator('[aria-label="Recent activity"].gx-has-dot');
		await dot.waitFor();
		failRecent = true;
		const failed = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/boards") && response.status() === 503);
		await page.clock.fastForward(30000);
		await (await failed).finished();
		await page.clock.fastForward(1000);
		expect(await dot.count()).toBe(1);
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
