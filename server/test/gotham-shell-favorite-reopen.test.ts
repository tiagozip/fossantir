import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("reopening a favorite from Recent activity preserves its title until the target loads and updates on rename", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let stars: unknown[] = [
		{ href: "/workspace/graph?graph=harbor-graph", title: "Harbor network", app: "graph" },
		{ href: "/workspace/dossier?object=inv_people%2Fp1", title: "Alice Morgan", app: "dossier" },
	];
	let puts = 0;
	let failGraph = true;
	let graphTitle = "Harbor network v2";
	const graphGate = Promise.withResolvers<void>();
	const graphRequested = Promise.withResolvers<void>();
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
				}
				return Response.json({ stars });
			}
			if (path === "/gotham/api/v1/graphs/harbor-graph") {
				if (request.method === "PUT") {
					const patch = (await request.json()) as { title?: string };
					if (patch.title) graphTitle = patch.title;
					return Response.json({ id: "harbor-graph", title: graphTitle, nodes: [], edges: [] });
				}
				graphRequested.resolve();
				await graphGate.promise;
				if (failGraph) return new Response("unavailable", { status: 503 });
				return Response.json({ id: "harbor-graph", title: graphTitle, nodes: [], edges: [] });
			}
			if (path === "/compass/api/resources/harbor-graph/name") {
				const body = (await request.json()) as { name: string };
				graphTitle = body.name;
				return new Response(null, { status: 204 });
			}
			if (path === "/compass/api/resources/harbor-graph") {
				return Response.json({ rid: "harbor-graph", name: graphTitle, namedAncestors: [{ rid: "ri.compass.main.folder.home", name: "Home" }, { rid: "harbor-graph", name: graphTitle }] });
			}
			if (path.startsWith("/api/v2/ontologies/")) return new Response("unavailable", { status: 503 });
			if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const prefsLoaded = page.waitForResponse((response) => response.url().endsWith("/prefs") && response.request().method() === "GET");
		await page.goto(`${server.url}workspace/gothamChatApp`);
		await (await prefsLoaded).finished();
		await page.locator(".gx-bar-chat").waitFor();

		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		await page.getByRole("menuitem", { name: "Harbor network", exact: true }).press("Enter");
		await page.waitForURL("**/workspace/graph?graph=harbor-graph");
		await graphRequested.promise;
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(puts).toBe(0);

		const failedGraph = page.waitForResponse((response) => response.url().endsWith("/gotham/api/v1/graphs/harbor-graph") && response.status() === 503);
		graphGate.resolve();
		await (await failedGraph).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(puts).toBe(0);

		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "Harbor network", exact: true }).count()).toBe(1);
		await page.getByRole("menuitem", { name: "Alice Morgan", exact: true }).press("Enter");
		await page.waitForURL("**/workspace/dossier?object=inv_people%2Fp1");
		await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
		expect(puts).toBe(0);

		failGraph = false;
		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		expect(await page.getByRole("menuitem", { name: "Alice Morgan", exact: true }).count()).toBe(1);
		await page.getByRole("menuitem", { name: "Harbor network", exact: true }).press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.includes("Harbor network v2"));
		await page.waitForFunction(() => document.querySelector('[aria-label="Remove from favorites"]'));
		expect(puts).toBe(1);

		await page.locator(".gx-bar-artifact .gx-artifact-title").click();
		const titleInput = page.getByRole("textbox", { name: "Title", exact: true });
		await titleInput.fill("Harbor final");
		await titleInput.press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.includes("Harbor final"));
		await page.getByRole("button", { name: "Recent activity", exact: true }).click();
		await page.getByRole("menuitem", { name: "Harbor final", exact: true }).waitFor();
		expect(puts).toBe(2);
	} finally {
		graphGate.resolve();
		await browser.close();
		server.stop(true);
	}
}, 120_000);
