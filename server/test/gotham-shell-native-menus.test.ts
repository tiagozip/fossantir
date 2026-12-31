import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

const serve = async (seed: Record<string, unknown[]> = {}) => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((log) => log.message).join("\n"));
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	return Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			const kind = path.match(/^\/gotham\/api\/v1\/([a-z]+)$/)?.[1];
			if (kind && seed[kind]) return Response.json({ data: seed[kind] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
};

test("Chat and Object Explorer carry the menu strips the public service definition stills show", async () => {
	const server = await serve();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
		await page.goto(`${server.url}workspace/gothamChatApp`);
		await page.locator(".gx-bar").waitFor();
		expect((await page.locator(".gx-bar-menus .gx-bar-menu").allInnerTexts()).filter(Boolean)).toEqual(["File", "View", "Selection", "Help"]);
		await page.goto(`${server.url}workspace/objectExplorer`);
		await page.locator(".gx-bar").waitFor();
		expect((await page.locator(".gx-bar-menus .gx-bar-menu").allInnerTexts()).filter(Boolean)).toEqual(["File", "Edit", "View", "Develop", "Exploration", "Window", "Help"]);
		for (const [menu, rows] of [
			["Develop", ["Functions", "Ontology manager"]],
			["Exploration", ["New exploration", "Find objects"]],
		] as const) {
			await page.getByRole("button", { name: menu, exact: true }).click();
			const items = page.locator(".bp6-popover-content [role=menuitem]");
			await items.first().waitFor();
			expect(await items.allInnerTexts()).toEqual([...rows]);
			await page.keyboard.press("Escape");
			await items.first().waitFor({ state: "detached" });
		}
		await page.getByRole("button", { name: "Window", exact: true }).click();
		const windowRows = page.locator(".bp6-popover-content [role=menuitem]");
		await windowRows.first().waitFor();
		const labels = await windowRows.allInnerTexts();
		expect(labels).toContain("Open Chat");
		expect(labels).not.toContain("Open Object Explorer");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Chat Selection opens the message filter from the bar", async () => {
	const server = await serve({ channels: [{ id: "c1", name: "Watch floor", members: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }], messages: [] });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
		await page.goto(`${server.url}workspace/gothamChatApp`);
		await page.locator(".gx-bar").waitFor();
		expect(await page.getByRole("textbox", { name: "Search messages" }).count()).toBe(0);
		await page.getByRole("button", { name: "Selection", exact: true }).click();
		await page.getByRole("menuitem", { name: "Find in conversation" }).click();
		const filter = page.getByRole("textbox", { name: "Search messages" });
		await filter.waitFor({ timeout: 15_000 });
		expect(await filter.inputValue()).toBe("");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("the Chat bar with its four menus stays scrollable to its last control at 480 and 320 px", async () => {
	const server = await serve();
	const browser = await chromium.launch();
	try {
		for (const width of [480, 320]) {
			const page = await browser.newPage({ viewport: { width, height: 600 } });
			await page.goto(`${server.url}workspace/gothamChatApp`);
			await page.locator(".gx-bar").waitFor();
			const bar = await page.locator(".gx-bar").evaluate((el) => ({ overflow: getComputedStyle(el).overflowX, scroll: el.scrollWidth, client: el.clientWidth }));
			expect(bar.overflow).toBe("auto");
			expect(bar.scroll).toBeGreaterThan(bar.client);
			await page.locator(".gx-bar").evaluate((el) => {
				el.scrollLeft = el.scrollWidth;
			});
			const last = await page.locator(".gx-bar").evaluate((el) => {
				const controls = Array.from(el.querySelectorAll("button, a, input")).filter((node) => node.getBoundingClientRect().width > 0);
				const rect = controls[controls.length - 1].getBoundingClientRect();
				return { x: rect.x, right: rect.right };
			});
			expect(last.x).toBeGreaterThanOrEqual(0);
			expect(last.right).toBeLessThanOrEqual(width + 1);
			await page.close();
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
