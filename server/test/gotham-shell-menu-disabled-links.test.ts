import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("app menus leave out shortcuts to turned off apps", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let apps: Record<string, { enabled: boolean }> = { explorer: { enabled: false }, workbench: { enabled: false } };
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const menuText = async (name: string) => {
			await page.getByRole("button", { name, exact: true }).click();
			const text = await page.locator(".gx-app-menu").innerText();
			await page.keyboard.press("Escape");
			await page.locator(".gx-app-menu").waitFor({ state: "detached" });
			return text;
		};
		await page.goto(`${server.url}workspace/gaiaHomeApp`);
		await page.locator(".gx-bar-gaia").waitFor();
		expect(await page.getByRole("button", { name: "Insert", exact: true }).count()).toBe(0);
		const edit = await menuText("Edit");
		expect(edit).toContain("Copy link");
		expect(edit).not.toContain("Find objects");
		apps = { explorer: { enabled: true }, workbench: { enabled: false } };
		await page.reload();
		await page.locator(".gx-bar-gaia").waitFor();
		const insert = await menuText("Insert");
		expect(insert).toContain("Objects from Object Explorer");
		expect(insert).not.toContain("Cards from Workbench");
		expect(await menuText("Edit")).toContain("Find objects");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
