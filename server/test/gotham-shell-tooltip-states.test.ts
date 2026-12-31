import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("shell tooltips let pointer input through and Escape dismisses without moving focus", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`, { waitUntil: "domcontentloaded" });
		for (const name of ["Copy link", "Quick actions", "Recent activity", "No unread notifications"]) {
			const trigger = page.getByRole("button", { name, exact: true });
			await page.mouse.move(800, 600);
			await trigger.focus();
			const tip = page.locator(".bp6-tooltip:visible");
			await tip.waitFor();
			expect(await tip.evaluate((node) => getComputedStyle(node).pointerEvents), name).toBe("none");
			await page.keyboard.press("Escape");
			await tip.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((node) => document.activeElement === node), name).toBe(true);
			await page.waitForTimeout(450);
			expect(await page.locator(".bp6-tooltip:visible").count(), name).toBe(0);
			await page.getByRole("textbox", { name: "Search", exact: true }).focus();
			await trigger.hover();
			await page.locator(".bp6-tooltip:visible").waitFor();
			await page.keyboard.press("Escape");
			await page.locator(".bp6-tooltip:visible").waitFor({ state: "hidden" });
			await page.mouse.move(800, 600);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
