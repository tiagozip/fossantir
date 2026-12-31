import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { expect as check } from "../../scripts/playwright-expect";

test("failed map save Retry keeps keyboard focus through a held write", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find(item => item.path.endsWith(".js"));
	const style = build.outputs.find(item => item.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing build outputs");
	const js = await script.text();
	const css = `${await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text()}\n${await style.text()}`;
	let writes = 0;
	let release: (() => void) | undefined;
	const server = Bun.serve({ port: 0, async fetch(req) {
		const path = new URL(req.url).pathname;
		if (path === "/workspace/gaiaHomeApp") return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, defaults: { gaiaBasemap: "dark" }, apps: { gaia: { enabled: true } } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "u1", username: "editor", displayName: "Editor" });
		if (path.endsWith("/prefs")) return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
		if (path === "/gotham/api/v1/maps/m1" && req.method === "GET") return Response.json({ id: "m1", title: "Map", annotations: [] });
		if (path === "/gotham/api/v1/maps/m1" && req.method === "PUT") {
			const attempt = ++writes;
			if (attempt > 1) await new Promise<void>(resolve => { release = resolve; });
			return attempt < 3 ? Response.json({}, { status: 503 }) : Response.json({ ...await req.json(), id: "m1", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" });
		}
		return Response.json({ data: [] });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
		await page.route("**/*", route => new URL(route.request().url()).origin === `http://localhost:${server.port}` ? route.continue() : route.abort());
		await page.goto(`http://localhost:${server.port}/workspace/gaiaHomeApp?map=m1`);
		await page.locator(".gx-map-area").waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		const alert = page.getByRole("alert").filter({ hasText: "Map could not be saved." });
		await check(alert).toBeVisible();
		const search = page.getByRole("textbox", { name: "Search this map", exact: true });
		await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
		await check(alert).not.toBeVisible();
		await check(page.getByRole("status").filter({ hasText: "Saving map" })).toBeVisible();
		expect(writes).toBe(2);
		release?.();
		await check(alert).toBeVisible();
		expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
		await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
		await check(alert).not.toBeVisible();
		await search.fill("keep focus");
		expect(writes).toBe(3);
		release?.();
		await check(page.getByRole("status").filter({ hasText: "Saving map" })).not.toBeVisible();
		await check(alert).not.toBeVisible();
		expect(await search.evaluate(el => el === document.activeElement)).toBe(true);
		expect(await search.inputValue()).toBe("keep focus");
	} finally {
		release?.();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
