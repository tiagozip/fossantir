import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("War Room artifact caret does not offer inert Save or Save to", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const room = { id: "room-a", title: "Harbor operations", status: "active", objects: [], tasks: [], log: [], members: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/rooms") return Response.json({ data: [room] });
			if (path === "/gotham/api/v1/rooms/room-a") return Response.json(room);
			if (path.startsWith("/compass/api/resources/")) return Response.json({ rid: "room-a", name: room.title, namedAncestors: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/operation?room=room-a`);
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Harbor operations", undefined, { timeout: 10_000 });
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		const menu = page.locator(".gx-artifact-list-frame");
		expect(await menu.getByRole("menuitem", { name: "Save", exact: true }).getAttribute("aria-disabled")).toBe("true");
		expect(await menu.getByRole("menuitem", { name: "Save to…", exact: true }).getAttribute("aria-disabled")).toBe("true");
		expect(await menu.getByRole("menuitem", { name: "Move…", exact: true }).getAttribute("aria-disabled")).toBeNull();
		expect(await menu.getByRole("menuitem", { name: "Open…", exact: true }).getAttribute("aria-disabled")).toBeNull();
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
