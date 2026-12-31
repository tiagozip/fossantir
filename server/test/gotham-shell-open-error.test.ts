import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("artifact open dialog distinguishes failed searches, retries, loading and empty results", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const pending = Promise.withResolvers<void>();
	let searches = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/compass/api/search") {
				searches++;
				if (searches === 1) return new Response("unavailable", { status: 503 });
				await pending.promise;
				if (searches === 2) return Response.json([]);
				return Response.json(["Alpha", "Beta", "Gamma"].map((name) => ({ result: { rid: name.toLowerCase(), name } })));
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Open…", exact: true }).click();
		const dialog = page.getByRole("dialog");
		await dialog.getByText("Could not load items").waitFor();
		for (const legacy of [false, true]) {
			const allowed = await dialog.getByPlaceholder("Search by name").evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(allowed).toBe(true);
		}
		expect(await dialog.getByText("Compass returned 503").count()).toBe(1);
		expect(await dialog.getByText("Nothing found").count()).toBe(0);
		await dialog.getByRole("button", { name: "Retry" }).click();
		await dialog.locator(".bp6-spinner").waitFor();
		expect(await dialog.getByPlaceholder("Search by name").evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await dialog.getByText("Could not load items").count()).toBe(0);
		pending.resolve();
		await dialog.getByText("Nothing found").waitFor();
		expect(searches).toBe(2);
		expect(await dialog.getByRole("button", { name: "Retry" }).count()).toBe(0);
		await dialog.getByPlaceholder("Search by name").fill("saved");
		const alpha = dialog.getByRole("menuitem", { name: /Alpha/ });
		const beta = dialog.getByRole("menuitem", { name: /Beta/ });
		const gamma = dialog.getByRole("menuitem", { name: /Gamma/ });
		await alpha.focus();
		for (const legacy of [false, true]) {
			await alpha.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(await dialog.count()).toBe(1);
			expect(new URL(page.url()).search).toBe("");
		}
		await page.keyboard.press("ArrowDown");
		expect(await beta.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("End");
		expect(await gamma.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Home");
		expect(await alpha.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await gamma.evaluate((el) => document.activeElement === el)).toBe(true);
		await page.keyboard.press("Enter");
		await page.waitForURL("**/workspace/graph?graph=gamma");
	} finally {
		pending.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
