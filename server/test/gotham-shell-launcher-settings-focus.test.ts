import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test.each([["Open applications", ".gx-launcher-menu"], ["Quick actions", ".gx-quick-menu"]])("%s keeps keyboard focus when settings remove the focused app", async (name, selector) => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const settingsReady = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") {
				await settingsReady.promise;
				return Response.json({ product: "gotham", admin: true, apps: { gaia: { enabled: false } }, defaults: {} });
			}
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		const trigger = page.getByRole("button", { name, exact: true });
		await trigger.focus();
		await page.keyboard.press("Enter");
		const menu = page.locator(selector);
		const gaia = menu.getByRole("menuitem", { name: "Gaia", exact: true });
		await gaia.waitFor();
		await gaia.focus();
		settingsReady.resolve();
		await gaia.waitFor({ state: "detached" });
		expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
		await page.keyboard.press("ArrowDown");
		expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
		if (name === "Quick actions") expect(await menu.getByRole("menuitem", { name: "Copy link" }).evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		settingsReady.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
