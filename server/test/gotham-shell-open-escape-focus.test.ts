import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("keyboard Open dialog Escape restores Artifact actions or File trigger focus", async () => {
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
			if (path === "/gotham/api/v1/graphs/fixture-graph") return Response.json({ id: "fixture-graph", title: "Fixture graph", nodes: [], edges: [] });
			if (path === "/compass/api/resources/fixture-graph") return Response.json({ rid: "fixture-graph", name: "Fixture graph", namedAncestors: [{ rid: "ri.compass.main.folder.home", name: "Home" }, { rid: "fixture-graph", name: "Fixture graph" }] });
			if (path === "/compass/api/resources/ri.compass.main.folder.home") return Response.json({ rid: "ri.compass.main.folder.home", name: "Home", type: "folder", namedAncestors: [] });
			if (path === "/compass/api/folders/ri.compass.main.folder.home/children") return Response.json({ values: [] });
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
		await page.goto(`${server.url}workspace/graph?graph=fixture-graph`);
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText("Home").waitFor();
		const caret = page.getByRole("button", { name: "Artifact actions", exact: true });
		await caret.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Open…", exact: true }).focus();
		await page.keyboard.press("Enter");
		const dialog = page.getByRole("dialog");
		await dialog.getByPlaceholder("Search by name").waitFor();
		await dialog.getByPlaceholder("Search by name").focus();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		expect(await caret.evaluate((el) => document.activeElement === el)).toBe(true);
		const fileMenu = page.getByRole("button", { name: "File", exact: true });
		await fileMenu.focus();
		await page.keyboard.press("Enter");
		const openFromFile = page.getByRole("menuitem", { name: "Open…", exact: true });
		await openFromFile.waitFor();
		await openFromFile.focus();
		await page.keyboard.press("Enter");
		await dialog.getByPlaceholder("Search by name").waitFor({ timeout: 5_000 });
		await dialog.getByPlaceholder("Search by name").focus();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		expect(await fileMenu.evaluate((el) => document.activeElement === el)).toBe(true);
		for (const name of ["Save to…", "Move…"]) {
			await caret.focus();
			await page.keyboard.press("Enter");
			await page.getByRole("menuitem", { name, exact: true }).focus();
			await page.keyboard.press("Enter");
			const picker = page.getByRole("dialog");
			await picker.getByRole("button", { name: name === "Save to…" ? "Save here" : "Move here" }).waitFor();
			await page.keyboard.press("Escape");
			await picker.waitFor({ state: "detached" });
			expect(await caret.evaluate((el) => document.activeElement === el)).toBe(true);
		}
	} finally {
		pending.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
