import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("navigation dismisses shell menus and restores the destination search query", async () => {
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
			if (path.endsWith("/prefs")) return Response.json({ stars: [{ href: "/workspace/objectExplorer?q=June%20%26%20July", title: "June review", app: "explorer" }] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/objectExplorer?q=June%20%26%20July`);
		const search = page.getByRole("textbox", { name: "Search", exact: true });
		expect(await search.inputValue()).toBe("June & July");
		const explorerSearch = page.getByRole("textbox", { name: "Search objects" });
		await explorerSearch.fill("beta route");
		await explorerSearch.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?q=beta%20route");
		expect(await search.inputValue()).toBe("beta route");
		await search.fill("unsent draft");
		await page.evaluate(() => {
			history.replaceState(null, "", `${location.pathname}${location.search}&view=table`);
			dispatchEvent(new Event("gotham:route"));
		});
		expect(await search.inputValue()).toBe("unsent draft");
		await explorerSearch.fill("");
		await explorerSearch.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer");
		expect(await search.inputValue()).toBe("");
		await page.goto(`${server.url}workspace/graph?q=unrelated`);
		expect(await search.inputValue()).toBe("");
		await search.fill("alpha");
		await search.press("Enter");
		await page.locator(".gx-bar-explorer").waitFor();
		await page.getByRole("button", { name: "Open applications" }).click();
		await page.getByRole("menuitem", { name: "Chat", exact: true }).click();
		await page.locator(".gx-bar-chat").waitFor();
		await search.fill("unsent beta");
		for (const [button, selector] of [["Open applications", ".gx-launcher-menu"], ["Quick actions", ".gx-quick-menu"], ["Recent activity", ".gx-recent-list-frame"]] as const) {
			await page.getByRole("button", { name: button, exact: true }).click();
			await page.locator(selector).waitFor();
			await page.goBack();
			await page.locator(".gx-bar-explorer").waitFor();
			await page.locator(selector).waitFor({ state: "detached", timeout: 3_000 });
			expect(await search.inputValue()).toBe("alpha");
			expect(await search.evaluate((node) => document.activeElement === node)).toBe(false);
			await page.goForward();
			await page.locator(".gx-bar-chat").waitFor();
			await search.fill("unsent beta");
		}
		await page.goBack();
		await page.locator(".gx-bar-explorer").waitFor();
		await search.fill("beta");
		await search.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?q=beta");
		await search.fill("unsent gamma");
		await page.goBack();
		await page.waitForURL("**/workspace/objectExplorer?q=alpha");
		expect(await search.inputValue()).toBe("alpha");
		await search.fill("unsent draft");
		await page.getByRole("button", { name: "Recent activity" }).click();
		await page.getByRole("menuitem", { name: "June review" }).press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?q=June%20%26%20July");
		expect(await search.inputValue()).toBe("June & July");
		await page.getByRole("button", { name: "Quick actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Graph", exact: true }).press("Enter");
		await page.locator(".gx-bar-graph").waitFor();
		expect(await search.inputValue()).toBe("");
		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		await page.locator('.gx-recent-list-frame a[href="/workspace/objectExplorer?q=June%20%26%20July"]').click();
		await page.waitForURL("**/workspace/objectExplorer?q=June%20%26%20July");
		expect(await search.inputValue()).toBe("June & July");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
