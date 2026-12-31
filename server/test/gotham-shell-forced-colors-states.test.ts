import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("shell bar preserves inset keyboard focus and forced-colors active indicators", async () => {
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
		if (path.endsWith("/prefs")) return Response.json({ stars: [{ href: "/workspace/graph?graph=fc-graph", title: "Focus check", app: "graph" }] });
		if (path === "/gotham/api/users/me") return Response.json({ id: "reviewer", username: "reviewer", displayName: "Reviewer" });
		if (path === "/gotham/api/v1/inboxmessages") return Response.json({ data: [{ id: "m1", key: "m1", title: "Review", at: "2026-01-01T00:00:00Z" }] });
		if (path === "/gotham/api/v1/graphs/fc-graph") return Response.json({ id: "fc-graph", title: "Focus check", nodes: [], edges: [] });
		if (path === "/compass/api/resources/fc-graph") return Response.json({ rid: "fc-graph", name: "Focus check", namedAncestors: [] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=fc-graph`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-artifact-title", { hasText: "Focus check" }).waitFor();
		await page.locator(".gx-inbox-tag.gx-hot").waitFor();

		const launcher = page.getByRole("button", { name: "Open applications", exact: true });
		await page.mouse.move(800, 600);
		await launcher.focus();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");
		const launcherFocus = await launcher.evaluate((node) => {
			const style = getComputedStyle(node);
			return { bg: style.backgroundColor, outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
		});
		expect(launcherFocus.bg).toBe("rgb(37, 42, 49)");
		expect(launcherFocus.outlineStyle).toBe("solid");
		expect(launcherFocus.outlineWidth).toBe("2px");
		expect(launcherFocus.outlineOffset).toBe("-2px");

		const file = page.locator(".gx-bar-menus .gx-bar-menu").first();
		await file.focus();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");
		expect(await file.evaluate((node) => getComputedStyle(node).outlineOffset)).toBe("-2px");

		await page.emulateMedia({ forcedColors: "active" });
		await page.mouse.move(800, 600);
		await file.click();
		await page.locator(".gx-app-menu").waitFor();
		const fcFileOpen = await file.evaluate((node) => {
			const style = getComputedStyle(node);
			return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
		});
		expect(fcFileOpen.outlineStyle).toBe("solid");
		expect(fcFileOpen.outlineWidth).toBe("1px");
		expect(fcFileOpen.outlineOffset).toBe("-2px");
		await page.keyboard.press("Escape");
		await page.locator(".gx-app-menu").waitFor({ state: "detached" });

		await launcher.click();
		await page.locator(".gx-launcher-menu").waitFor();
		const fcLauncherOpen = await launcher.evaluate((node) => getComputedStyle(node).outlineStyle);
		const fcActiveApp = await page.locator(".gx-launcher-menu .bp6-menu-item.bp6-active").evaluate((node) => {
			const style = getComputedStyle(node);
			return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
		});
		expect(fcLauncherOpen).toBe("solid");
		expect(fcActiveApp.outlineStyle).toBe("solid");
		expect(fcActiveApp.outlineWidth).toBe("1px");
		expect(fcActiveApp.outlineOffset).toBe("-1px");
		await page.keyboard.press("Escape");
		await page.locator(".gx-launcher-menu").waitFor({ state: "detached" });

		const hotBadge = await page.locator(".gx-inbox-tag.gx-hot").evaluate((node) => {
			const style = getComputedStyle(node);
			return { borderStyle: style.borderTopStyle, borderWidth: style.borderTopWidth, bg: style.backgroundColor, color: style.color };
		});
		expect(hotBadge.borderStyle).toBe("solid");
		expect(hotBadge.borderWidth).toBe("1px");
		expect(hotBadge.bg).not.toBe(hotBadge.color);

		const star = page.getByRole("button", { name: "Remove from favorites", exact: true });
		await star.waitFor();
		const fcStar = await star.evaluate((node) => {
			const style = getComputedStyle(node);
			return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset };
		});
		expect(fcStar.outlineStyle).toBe("solid");
		expect(fcStar.outlineWidth).toBe("1px");
		expect(fcStar.outlineOffset).toBe("-2px");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
