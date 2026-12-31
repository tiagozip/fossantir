import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("recent activity focuses the first row once delayed items load and returns focus on Escape", async () => {
	const built = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const graphsReady = Promise.withResolvers<void>();
	let graphCalls = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/graphs") {
				graphCalls++;
				if (graphCalls === 1) return Response.json({ data: [] });
				await graphsReady.promise;
				return Response.json({
					data: [
						{ id: "ri.gotham-artifact.0-0.otgraph-otgraph.g1", title: "Alpha network", updatedAt: "2026-01-03T00:00:00Z" },
						{ id: "ri.gotham-artifact.0-0.otgraph-otgraph.g2", title: "Beta network", updatedAt: "2026-01-02T00:00:00Z" },
					],
				});
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response(
				'<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>',
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar").waitFor();
		const recentButton = page.getByRole("button", { name: "Recent activity", exact: true });
		const activeText = () => page.evaluate(() => (document.activeElement?.getAttribute("aria-label") || document.activeElement?.textContent || "").trim());
		await recentButton.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Loading recent items" }).waitFor({ timeout: 5_000 });
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-recent-list-frame"), undefined, { timeout: 2_000 });
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Recent activity", undefined, { timeout: 2_000 });
		await page.locator(".gx-recent-list-frame").waitFor({ state: "detached" });
		expect(await page.locator(".gx-recent-list-frame").count()).toBe(0);
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Loading recent items" }).waitFor({ timeout: 5_000 });
		await page.waitForFunction(() => document.activeElement?.classList.contains("gx-recent-list-frame"), undefined, { timeout: 2_000 });
		graphsReady.resolve();
		await page.getByRole("menuitem", { name: /Alpha network/ }).waitFor({ timeout: 5_000 });
		await page.waitForFunction(() => (document.activeElement?.textContent ?? "").includes("Alpha network"), undefined, { timeout: 2_000 });
		expect(await activeText()).toContain("Alpha network");
		await page.keyboard.press("ArrowDown");
		expect(await activeText()).toContain("Beta network");
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Recent activity", undefined, { timeout: 2_000 });
		await page.locator(".gx-recent-list-frame").waitFor({ state: "detached" });
		expect(await page.locator(".gx-recent-list-frame").count()).toBe(0);
	} finally {
		graphsReady.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
