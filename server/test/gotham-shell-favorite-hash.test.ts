import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("favorite selection and saved target include hash-routed app tabs", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	let stars: unknown[] = ["/gotham/chat"];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) {
				if (request.method === "PUT") stars = ((await request.json()) as { stars: unknown[] }).stars;
				return Response.json({ stars });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/gaiaHomeApp#/?tab=sheets`);
		const star = page.getByRole("button", { name: "Add to favorites" });
		await star.waitFor();
		await star.click();
		await page.waitForFunction(() => document.querySelector('[aria-label="Remove from favorites"]'));
		await page.waitForFunction(() => location.hash.includes("tab=sheets"));
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/gaiaHomeApp#/?tab=videos");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: "Add to favorites" }).waitFor();
		expect(await page.getByRole("button", { name: "Remove from favorites" }).count()).toBe(0);
		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		const favorite = page.locator(".gx-recent-menu").locator('[href="/workspace/gaiaHomeApp#/?tab=sheets"]');
		await favorite.waitFor();
		expect(await favorite.count()).toBe(1);
		const chat = page.locator('.gx-recent-menu [href="/workspace/gothamChatApp"]');
		await chat.press("Enter");
		await page.locator(".gx-bar-chat").waitFor();
		expect(new URL(page.url()).pathname).toBe("/workspace/gothamChatApp");
		await page.getByRole("button", { name: "Remove from favorites" }).waitFor();
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
