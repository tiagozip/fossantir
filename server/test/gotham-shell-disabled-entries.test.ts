import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("inbox tag and search leave the bar while their apps are turned off", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let apps: Record<string, { enabled: boolean }> = { inbox: { enabled: false }, explorer: { enabled: false } };
	let inboxReads = 0;
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.includes("notifications") || path.includes("inbox")) inboxReads++;
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar-graph").waitFor();
		await page.getByRole("button", { name: "Recent activity" }).waitFor();
		await page.waitForFunction(() => !document.querySelector(".gx-bar-search"));
		expect(await page.getByRole("button", { name: /notification/ }).count()).toBe(0);
		expect(await page.getByRole("textbox", { name: "Search" }).count()).toBe(0);
		const before = page.url();
		inboxReads = 0;
		await page.mouse.move(600, 400);
		await page.keyboard.press("Control+Space");
		await page.evaluate(() => window.dispatchEvent(new Event("gotham:inbox")));
		await page.waitForTimeout(300);
		expect(page.url()).toBe(before);
		expect(inboxReads).toBe(0);
		apps = { inbox: { enabled: true }, explorer: { enabled: true } };
		await page.evaluate((detail) => window.dispatchEvent(new CustomEvent("gotham:settings", { detail })), { product: "gotham", admin: true, apps, defaults: {} });
		await page.getByRole("button", { name: /notification/ }).waitFor();
		const search = page.getByRole("textbox", { name: "Search" });
		await search.waitFor();
		await page.keyboard.press("Control+Space");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search");
		await search.fill("harbor");
		await search.press("Enter");
		await page.waitForURL(/objectExplorer\?q=harbor/);
		expect(inboxReads).toBeGreaterThan(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
