import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test.each([["Recent activity", ".gx-recent-list-frame"], ["Share", ".gx-share-list-frame"]])("%s closes on Tab and Shift+Tab without trapping focus", async (button, menu) => {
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
			if (path === "/gotham/api/v1/graphs") return Response.json({ data: [{ id: "detail-graph", title: "Detail review", updatedAt: "2026-01-03T00:00:00Z" }] });
			if (path === "/gotham/api/v1/graphs/detail-graph") return Response.json({ id: "detail-graph", title: "Detail review", nodes: [], edges: [] });
			if (path === "/compass/api/resources/detail-graph") return Response.json({ rid: "detail-graph", name: "Detail review", namedAncestors: [] });
			if (path === "/compass/api/roles") return Response.json({ resourceRolesResultMap: { "detail-graph": { grants: [{ role: "compass:view", principal: { type: "EVERYONE" } }] } } });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		await page.locator(".gx-bar-graph").waitFor();
		const trigger = page.getByRole("button", { name: button, exact: true });
		await trigger.waitFor();
		if (button === "Share") await page.waitForFunction(() => document.querySelector(".gx-bar-share")?.textContent?.trim() === "Share 1");
		for (const key of ["Tab", "Shift+Tab"]) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction((selector) => !!document.activeElement?.closest(selector) && document.activeElement?.getAttribute("role") === "menuitem", menu);
			expect(await trigger.getAttribute("aria-expanded")).toBe("true");
			await page.keyboard.press(key);
			await page.locator(menu).waitFor({ state: "detached", timeout: 5_000 });
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(false);
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-popover"))).toBe(false);
		}
		for (let attempt = 0; attempt < 6; attempt++) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction((selector) => !!document.activeElement?.closest(selector) && document.activeElement?.getAttribute("role") === "menuitem", menu);
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-popover"))).toBe(false);
			await page.locator(menu).waitFor({ state: "detached", timeout: 5_000 });
			expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(false);
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
