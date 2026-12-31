import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("shell Search does not submit while confirming composed text", async () => {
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
		await search.focus();
		const session = await page.context().newCDPSession(page);
		await session.send("Input.imeSetComposition", { text: "candidate", selectionStart: 9, selectionEnd: 9 });
		await page.keyboard.press("Enter");
		expect(new URL(page.url()).pathname).toBe("/workspace/graph");
		expect(await search.inputValue()).toBe("candidate");
		expect(await search.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await search.evaluate((node) => {
			const event = new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true });
			node.dispatchEvent(event);
			return event.defaultPrevented;
		})).toBe(true);
		await session.send("Input.insertText", { text: "candidate" });
		await page.keyboard.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?q=candidate");
		expect(new URL(page.url()).searchParams.get("q")).toBe("candidate");
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
