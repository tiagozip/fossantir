import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { expect as check } from "../../scripts/playwright-expect";

test("Gaia floating menus remain dismissible beside desktop object authoring", async () => {
	const build = await Bun.build({ entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(build.success).toBe(true);
	const script = build.outputs.find((item) => item.path.endsWith(".js"));
	const style = build.outputs.find((item) => item.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing build outputs");
	const js = await script.text();
	const core = await Bun.file("node_modules/@blueprintjs/core/lib/css/blueprint.css").text();
	const css = `${core}\n${await style.text()}`;
	const server = Bun.serve({ port: 0, fetch(req) {
		const path = new URL(req.url).pathname;
		if (path === "/workspace/gaiaHomeApp") return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
		if (path.endsWith("worker.js")) return new Response("self.onmessage=()=>{}", { headers: { "content-type": "text/javascript" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, defaults: { gaiaBasemap: "dark", gaiaMode: "map", workbenchStages: [] }, apps: { gaia: { enabled: true } } });
		if (path === "/gotham/api/users/me") return Response.json({ id: "editor", username: "editor", displayName: "Editor", initials: "ED" });
		if (path === "/gotham/api/users/me/prefs") return Response.json({ stars: [], favorites: [], muted: [], seen: {} });
		if (path.endsWith("/fullMetadata")) return Response.json({ objectTypes: {}, actionTypes: {}, interfaceTypes: {} });
		return Response.json({ data: [] });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
		await page.route(/https:\/\//, (route) => route.abort());
		await page.goto(`http://localhost:${server.port}/workspace/gaiaHomeApp`, { waitUntil: "domcontentloaded" });
		const annotation = page.getByRole("button", { name: "Draw annotation", exact: true });
		const create = page.getByRole("button", { name: "Create object", exact: true });
		const basemap = page.getByRole("button", { name: "Basemap", exact: true });
		for (const width of [1920, 1280, 1200]) {
			await page.setViewportSize({ width, height: 900 });
			await create.click();
			await check(page.getByText("No compatible object types configured.", { exact: true })).toBeVisible();
			await basemap.click();
			await check(page.getByRole("menuitem", { name: "Google satellite", exact: true })).toBeVisible();
			const menu = await page.locator(".bp6-popover-content").boundingBox();
			expect(menu?.x).toBeGreaterThanOrEqual(0);
			expect((menu?.x ?? 0) + (menu?.width ?? 0)).toBeLessThanOrEqual(width);
			await page.getByRole("menuitem", { name: "Google satellite", exact: true }).focus();
			await page.keyboard.press("Escape");
			await check(page.getByRole("menuitem", { name: "Google satellite", exact: true })).not.toBeVisible();
			await annotation.click();
			await check(page.getByLabel("Create object type")).not.toBeVisible();
			await basemap.click();
			await page.getByRole("menuitem", { name: "Google satellite", exact: true }).click();
			await check(page.getByRole("menuitem", { name: "Google satellite", exact: true })).not.toBeVisible();
			await create.click();
			await check(page.getByLabel("Create object type")).toBeVisible();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
