import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

const buildShell = async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	return { js, css: `${blueprint}\n${own}` };
};

test("delayed rename 409 across A->B->A is suppressed while delayed same-RID 200 reaches reopened A", async () => {
	const { js, css } = await buildShell();
	const conflictStarted = Promise.withResolvers<void>();
	const conflictGate = Promise.withResolvers<void>();
	const successStarted = Promise.withResolvers<void>();
	const successGate = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/v1/graphs/")) {
				const id = path.split("/").at(-1);
				return Response.json({ id, title: id === "graph-a" ? "Graph Alpha" : "Graph Beta", nodes: [], edges: [] });
			}
			if (path === "/compass/api/resources/graph-a/name") {
				const { name } = (await request.json()) as { name?: string };
				if (name === "Conflicting Alpha") {
					conflictStarted.resolve();
					await conflictGate.promise;
					return new Response("Conflict", { status: 409 });
				}
				if (name === "Committed Alpha") {
					successStarted.resolve();
					await successGate.promise;
					return Response.json({});
				}
				return Response.json({});
			}
			if (path.startsWith("/compass/api/resources/")) {
				const rid = path.split("/").at(-1);
				const name = rid === "graph-a" ? "Graph Alpha" : "Graph Beta";
				return Response.json({ rid, name, namedAncestors: [{ rid: `${rid}-folder`, name: `${rid} folder` }, { rid, name }] });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		page.setDefaultTimeout(20_000);
		const openGraph = async (rid: string, expectedTitle: string) => {
			await page.evaluate((id) => {
				history.pushState(null, "", `/workspace/graph?graph=${id}`);
				dispatchEvent(new PopStateEvent("popstate"));
			}, rid);
			await page.locator(".gx-artifact-title", { hasText: expectedTitle }).waitFor();
			await page.getByRole("link", { name: `${rid} folder`, exact: true }).waitFor();
		};
		const submitRename = async (name: string) => {
			await page.locator(".gx-bar-artifact .bp6-editable-text").click();
			const input = page.getByLabel("Title", { exact: true });
			await input.fill(name);
			await input.press("Enter");
		};

		await page.goto(`${server.url}workspace/graph?graph=graph-a`, { waitUntil: "domcontentloaded", timeout: 30_000 });
		await page.locator(".gx-artifact-title", { hasText: "Graph Alpha" }).waitFor();
		await page.getByRole("link", { name: "graph-a folder", exact: true }).waitFor();

		await submitRename("Conflicting Alpha");
		await conflictStarted.promise;
		await openGraph("graph-b", "Graph Beta");
		await openGraph("graph-a", "Graph Alpha");
		const conflictResp = page.waitForResponse("**/compass/api/resources/graph-a/name");
		conflictGate.resolve();
		const r409 = await conflictResp;
		expect(r409.status()).toBe(409);
		await r409.text();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.locator(".gx-bar-artifact .gx-file-error").count()).toBe(0);
		expect(await page.locator(".gx-artifact-title").innerText()).toBe("Graph Alpha");

		await submitRename("Committed Alpha");
		await successStarted.promise;
		await openGraph("graph-b", "Graph Beta");
		await openGraph("graph-a", "Graph Alpha");
		const okResp = page.waitForResponse("**/compass/api/resources/graph-a/name");
		successGate.resolve();
		const r200 = await okResp;
		expect(r200.status()).toBe(200);
		await r200.text();
		await page.locator(".gx-artifact-title", { hasText: "Committed Alpha" }).waitFor();
		expect(await page.title()).toBe("Committed Alpha | Graph");
	} finally {
		conflictGate.resolve();
		successGate.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
