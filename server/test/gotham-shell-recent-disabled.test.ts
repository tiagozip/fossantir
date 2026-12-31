import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("recent activity leaves out favorites and saved files of turned off apps", async () => {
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
	let enabled = false;
	let graphRequests = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: { graph: { enabled }, workbench: { enabled: true } }, defaults: {} });
			if (path.endsWith("/prefs"))
				return Response.json({
					stars: [
						{ href: "/workspace/graph?graph=ri.gotham-artifact.0-0.otgraph-otgraph.g1", title: "Harbor network" },
						{ href: "/workspace/targetWorkbench?board=ri.gotham-artifact.0-0.workbench-board.b1", title: "Intake board", app: "workbench" },
					],
				});
			if (path === "/gotham/api/v1/graphs") {
				graphRequests++;
				if (!enabled) {
					if (graphRequests > 1) return new Response("Unavailable", { status: 503 });
					return Response.json({ data: [{ id: "ri.gotham-artifact.0-0.otgraph-otgraph.g0", title: "Hidden future graph", updatedAt: "2099-01-01T00:00:00.000Z" }] });
				}
				return Response.json({ data: Array.from({ length: 8 }, (_, i) => ({ id: `ri.gotham-artifact.0-0.otgraph-otgraph.g${i + 2}`, title: `Port network ${i}`, updatedAt: "2026-01-03T00:00:00Z" })) });
			}
			if (path === "/gotham/api/v1/boards") return Response.json({ data: [{ id: "ri.gotham-artifact.0-0.workbench-board.b2", name: "Triage board", updatedAt: "2026-01-02T00:00:00Z" }] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response(
				'<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>',
				{ headers: { "content-type": "text/html" } },
			);
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const rows = async (expected: string) => {
			const recent = page.getByRole("button", { name: "Recent activity", exact: true });
			await recent.click();
			const menu = page.locator(".gx-recent-list-frame");
			await menu.getByRole("menuitem", { name: new RegExp(expected) }).waitFor({ timeout: 10_000 });
			const text = await menu.innerText();
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "detached" });
			return text;
		};
		await page.clock.install();
		const firstGraph = page.waitForResponse("**/gotham/api/v1/graphs");
		await page.goto(`${server.url}workspace/targetWorkbench`);
		await page.locator(".gx-bar").waitFor();
		await (await firstGraph).finished();
		await page.clock.fastForward(1000);
		expect(await page.locator('[aria-label="Recent activity"].gx-has-dot').count()).toBe(0);
		const off = await rows("Triage board");
		expect(off).toContain("Intake board");
		expect(off).toContain("Triage board");
		expect(off).not.toContain("Harbor network");
		expect(off).not.toContain("Port network");
		expect(off).not.toContain("could not load");
		enabled = true;
		await page.reload();
		await page.locator(".gx-bar").waitFor();
		const on = await rows("Port network 0");
		expect(on).toContain("Harbor network");
		expect(on).toContain("Port network");
		expect(on).not.toContain("Triage board");
		for (const focused of ["Harbor network", "Port network 0"]) {
			await page.getByRole("button", { name: "Recent activity", exact: true }).click();
			const menu = page.locator(".gx-recent-list-frame");
			const removed = menu.getByRole("menuitem", { name: new RegExp(focused) });
			await removed.focus();
			await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:settings", { detail: { product: "gotham", admin: true, apps: { graph: { enabled: false }, workbench: { enabled: true } }, defaults: {} } })));
			await removed.waitFor({ state: "detached" });
			expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
			await page.keyboard.press("ArrowDown");
			expect(await menu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "detached" });
			await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:settings", { detail: { product: "gotham", admin: true, apps: { graph: { enabled: true }, workbench: { enabled: true } }, defaults: {} } })));
		}
		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		const emptyMenu = page.locator(".gx-recent-list-frame");
		const lastRow = emptyMenu.getByRole("menuitem", { name: /Intake board/ });
		await lastRow.focus();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:settings", { detail: { product: "gotham", admin: true, apps: { graph: { enabled: false }, workbench: { enabled: false } }, defaults: {} } })));
		await emptyMenu.getByRole("menuitem", { name: "Nothing saved yet" }).waitFor();
		expect(await emptyMenu.evaluate((node) => node.contains(document.activeElement))).toBe(true);
		await page.keyboard.press("Escape");
		await emptyMenu.waitFor({ state: "detached" });
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Recent activity");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 120_000);
