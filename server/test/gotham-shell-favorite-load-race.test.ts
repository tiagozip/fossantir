import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("favorites wait for initial preferences before enabling writes",  async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const gate = Promise.withResolvers<void>();
	const getStarted = Promise.withResolvers<void>();
	let stars: unknown[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) {
				if (request.method === "PUT") {
					stars = ((await request.json()) as { stars: unknown[] }).stars;
					return Response.json({ stars });
				}
				getStarted.resolve();
				await gate.promise;
				return Response.json({ stars: [{ href: "/workspace/browser", title: "Browser", app: "browser" }] });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.goto(`${server.url}workspace/graph`);
		await getStarted.promise;
		const add = page.getByRole("button", { name: "Add to favorites" });
		await add.waitFor();
		expect(await add.getAttribute("aria-disabled")).toBe("true");
		await add.evaluate((node: HTMLButtonElement) => node.click());
		expect(stars).toEqual([]);
		const read = page.waitForResponse((response) => response.url().endsWith("/prefs") && response.request().method() === "GET");
		gate.resolve();
		await (await read).finished();
		await page.waitForFunction(() => document.querySelector('[aria-label="Add to favorites"]')?.getAttribute("aria-disabled") === "false");
		await add.click();
		const remove = page.getByRole("button", { name: "Remove from favorites" });
		await remove.waitFor();
		expect(stars).toEqual([
			{ href: "/workspace/browser", title: "Browser", app: "browser" },
			{ href: "/workspace/graph", title: "Untitled graph", app: "graph" },
		]);
		expect(await remove.count()).toBe(1);
	} finally {
		gate.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);

test("failed initial favorites read retries before writing so stored favorites are never overwritten", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let gets = 0;
	let puts = 0;
	let failRead = true;
	let stars: unknown[] = [{ href: "/workspace/browser", title: "Browser", app: "browser" }];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) {
				if (request.method === "PUT") {
					puts++;
					stars = ((await request.json()) as { stars: unknown[] }).stars;
					return Response.json({ stars });
				}
				gets++;
				if (failRead) return new Response("Unavailable", { status: 503 });
				return Response.json({ stars });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		const initialFail = page.waitForResponse((response) => response.url().endsWith("/prefs") && response.status() === 503);
		await page.goto(`${server.url}workspace/graph`);
		await (await initialFail).finished();
		const add = page.getByRole("button", { name: "Add to favorites" });
		await add.waitFor();
		await page.waitForFunction(() => document.querySelector('[aria-label="Add to favorites"]')?.getAttribute("aria-disabled") === "false");
		const secondFail = page.waitForResponse((response) => response.url().endsWith("/prefs") && response.status() === 503);
		await add.click();
		await (await secondFail).finished();
		await page.waitForFunction(() => document.querySelector('[aria-label="Add to favorites"]')?.getAttribute("aria-disabled") === "false");
		expect(puts).toBe(0);
		const failedGets = gets;
		failRead = false;
		await add.click();
		const remove = page.getByRole("button", { name: "Remove from favorites" });
		await remove.waitFor();
		expect(gets).toBe(failedGets + 1);
		expect(puts).toBe(1);
		expect(stars).toEqual([
			{ href: "/workspace/browser", title: "Browser", app: "browser" },
			{ href: "/workspace/graph", title: "Untitled graph", app: "graph" },
		]);
		failRead = true;
		await page.reload();
		await add.waitFor();
		await page.waitForFunction(() => document.querySelector('[aria-label="Add to favorites"]')?.getAttribute("aria-disabled") === "false");
		failRead = false;
		await add.click();
		await remove.waitFor();
		expect(puts).toBe(1);
		expect(stars).toHaveLength(2);
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
