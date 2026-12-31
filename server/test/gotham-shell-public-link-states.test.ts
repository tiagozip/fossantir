import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Share public-link loading and failed reads remain visible and keyboard-retryable", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const gates = Array.from({ length: 3 }, () => Promise.withResolvers<void>());
	let reads = 0;
	const server = Bun.serve({ port: 0, idleTimeout: 120, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path === "/gotham/api/public-links/state-graph") {
			const attempt = reads++;
			await gates[attempt]?.promise;
			if (attempt < 2) return new Response("Unavailable", { status: 503 });
			return Response.json({ allowed: true, canManage: true, link: null });
		}
		if (path === "/gotham/api/v1/graphs/state-graph") return Response.json({ id: "state-graph", title: "State review", nodes: [], edges: [] });
		if (path === "/compass/api/resources/state-graph") return Response.json({ rid: "state-graph", name: "State review", namedAncestors: [] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		page.setDefaultTimeout(15_000);
		await page.goto(`${server.url}workspace/graph?graph=state-graph`);
		await page.locator(".gx-artifact-title", { hasText: "State review" }).waitFor();
		await page.getByRole("button", { name: "Share", exact: true }).click();
		const panel = page.locator(".gx-public-link");
		const loading = panel.getByRole("status");
		await loading.waitFor();
		expect(await loading.innerText()).toBe("Loading public link");
		expect(await loading.locator(".bp6-spinner").count()).toBe(1);
		gates[0].resolve();
		await panel.getByRole("alert").waitFor();
		expect(await panel.getByRole("alert").innerText()).toBe("Could not load the public link.");
		const retry = panel.getByRole("button", { name: "Retry", exact: true });
		await page.locator(".gx-share-list-frame").getByRole("menuitem", { name: "Copy link", exact: true }).focus();
		await page.keyboard.press("Tab");
		expect(await retry.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Shift+Tab");
		expect(await page.locator(".gx-share-list-frame").evaluate((node) => node.contains(document.activeElement))).toBe(true);
		await page.keyboard.press("Tab");
		expect(await retry.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Enter");
		await loading.waitFor();
		expect(await panel.evaluate((node) => document.activeElement === node)).toBe(true);
		gates[1].resolve();
		await retry.waitFor();
		expect(await retry.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Enter");
		await loading.waitFor();
		gates[2].resolve();
		const toggle = panel.getByLabel("Anyone with the link can view");
		await toggle.waitFor();
		expect(await toggle.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(reads).toBe(3);
		expect(await panel.getByRole("alert").count()).toBe(0);
		await page.keyboard.press("Escape");
		await panel.waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: "Share", exact: true }).evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		for (const gate of gates) gate.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
