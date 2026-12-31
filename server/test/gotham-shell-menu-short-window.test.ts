import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("shell menus stay inside a short window", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar-graph").waitFor();
		const cases = [
			{ button: "File", menu: ".gx-app-menu" },
			{ button: "Open applications", menu: ".gx-launcher-menu" },
			{ button: "Quick actions", menu: ".gx-quick-menu" },
			{ button: "Account", menu: ".gx-account-menu" },
			{ button: "Recent activity", menu: ".gx-recent-list-frame" },
		];
		for (const height of [200, 140]) {
			await page.setViewportSize({ width: 1280, height });
			for (const { button, menu } of cases) {
				await page.getByRole("button", { name: button, exact: true }).click();
				await page.locator(menu).waitFor();
				await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
				const box = await page.evaluate((selector) => {
					const rect = document.querySelector(selector)?.getBoundingClientRect();
					return rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } : undefined;
				}, menu);
				expect(box, `${button} ${height}`).toBeDefined();
				expect(box?.bottom ?? 0, `${button} ${height} bottom`).toBeLessThanOrEqual(height + 1);
				expect(box?.top ?? 0, `${button} ${height} top`).toBeGreaterThanOrEqual(-1);
				expect(box?.right ?? 0, `${button} ${height} right`).toBeLessThanOrEqual(1281);
				expect(box?.left ?? 0, `${button} ${height} left`).toBeGreaterThanOrEqual(-1);
				await page.keyboard.press("Escape");
				await page.locator(menu).waitFor({ state: "detached" });
			}
		}
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 900_000);
