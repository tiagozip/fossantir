import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("mounted shell search preserves focus, selection, clearing and encoded submission", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		const search = page.getByRole("textbox", { name: "Search", exact: true });
		await search.waitFor();
		const field = page.locator(".gx-bar-search");
		expect(await search.getAttribute("aria-keyshortcuts")).toBe("Control+Space");
		expect(await field.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
		await page.keyboard.press("Control+Space");
		expect(await search.evaluate((el) => document.activeElement === el)).toBe(true);
		expect(await field.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("rgba(76, 144, 240, 0.6) 0px 0px 0px 2px");
		await search.fill("Previous query");
		await page.keyboard.press("Control+Space");
		expect(await search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 14]);
		await page.keyboard.type("New query");
		expect(await search.inputValue()).toBe("New query");
		for (const event of [
			{ key: "Escape", code: "Escape", isComposing: true, keyCode: 0 },
			{ key: "Escape", code: "Escape", isComposing: false, keyCode: 229 },
		]) {
			await search.dispatchEvent("keydown", { ...event, bubbles: true });
			expect(await search.inputValue()).toBe("New query");
			expect(await search.evaluate((el) => document.activeElement === el)).toBe(true);
		}
		await page.keyboard.press("Escape");
		expect(await search.inputValue()).toBe("");
		expect(await search.evaluate((el) => document.activeElement === el)).toBe(false);
		expect(await field.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");
		expect(new URL(page.url()).pathname).toBe("/workspace/graph");
		await page.setViewportSize({ width: 320, height: 220 });
		await page.locator(".gx-bar").evaluate((el) => { el.scrollLeft = 0; });
		await page.keyboard.press("Control+Space");
		expect(await search.evaluate((el) => document.activeElement === el)).toBe(true);
		const bounds = await search.boundingBox();
		if (!bounds) throw new Error("Missing focused search input");
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
		expect(bounds.y + bounds.height).toBeLessThanOrEqual(220);
		await search.fill("  A & B / C  ");
		await page.keyboard.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?q=A%20%26%20B%20%2F%20C");
		expect(new URL(page.url()).searchParams.get("q")).toBe("A & B / C");
		expect(await search.inputValue()).toBe("  A & B / C  ");
		await search.fill("  ");
		await page.keyboard.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer");
		expect(new URL(page.url()).search).toBe("");
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
