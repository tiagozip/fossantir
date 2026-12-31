import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("favorite selection follows same-app query navigation and ignores failed preference writes", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	let stars: unknown[] = [];
	let failWrite = false;
	const writeGate = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) {
				if (request.method === "PUT") {
					if (failWrite) {
						await writeGate.promise;
						return new Response("Unavailable", { status: 503 });
					}
					stars = ((await request.json()) as { stars: unknown[] }).stars;
				}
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
		await page.goto(`${server.url}workspace/objectExplorer?q=alpha`);
		const add = page.getByRole("button", { name: "Add to favorites" });
		const remove = page.getByRole("button", { name: "Remove from favorites" });
		await add.waitFor();
		await add.click();
		await remove.waitFor();
		const search = page.getByRole("textbox", { name: "Search", exact: true });
		await search.fill("beta");
		await search.press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?q=beta");
		expect(await add.count()).toBe(1);
		expect(await remove.count()).toBe(0);
		failWrite = true;
		const failed = page.waitForResponse((response) => response.url().endsWith("/prefs") && response.status() === 503);
		await add.focus();
		await page.keyboard.press("Enter");
		expect(await add.getAttribute("aria-disabled")).toBe("true");
		expect(await add.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await add.getAttribute("aria-pressed")).toBe("false");
		writeGate.resolve();
		await (await failed).finished();
		await add.waitFor({ state: "visible" });
		await page.waitForFunction(() => document.querySelector('[aria-label="Add to favorites"]')?.getAttribute("aria-disabled") === "false");
		expect(await add.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await add.getAttribute("aria-pressed")).toBe("false");
		expect(await remove.count()).toBe(0);
		await page.evaluate(() => {
			history.replaceState(null, "", "/workspace/objectExplorer?q=alpha");
			dispatchEvent(new Event("gotham:route"));
		});
		await remove.waitFor();
		expect(await remove.getAttribute("aria-pressed")).toBe("true");
	} finally {
		writeGate.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
