import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const foundry = { rid: "ri.compass.main.folder.0", name: "Foundry", type: "folder" };
const home = { rid: "ri.compass.main.folder.home", name: "Home", type: "folder" };
const child = { rid: "ri.compass.main.folder.child", name: "Operations", type: "folder" };

const buildShell = async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	return { js, css: `${blueprint}\n${own}` };
};

test("FolderPicker locks folder browsing controls while Move is pending", async () => {
	const { js, css } = await buildShell();
	const moveStarted = Promise.withResolvers<void>();
	const releaseMove = Promise.withResolvers<void>();
	const childRequests: string[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/graphs/graph-a") return Response.json({ id: "graph-a", title: "Graph Alpha", nodes: [], edges: [] });
			if (path === "/compass/api/resources/graph-a") return Response.json({ rid: "graph-a", name: "Graph Alpha", type: "otgraph-otgraph", namedAncestors: [foundry, home, { rid: "graph-a", name: "Graph Alpha" }] });
			if (path === `/compass/api/resources/${home.rid}`) return Response.json({ ...home, namedAncestors: [foundry, home] });
			if (path === `/compass/api/resources/${foundry.rid}`) return Response.json({ ...foundry, namedAncestors: [foundry] });
			if (path === `/compass/api/resources/${child.rid}`) return Response.json({ ...child, namedAncestors: [foundry, home, child] });
			if (path.includes("/children")) {
				childRequests.push(path);
				return Response.json({ values: path.includes(home.rid) ? [child] : [] });
			}
			if (path === "/compass/api/resources/move") {
				moveStarted.resolve();
				await releaseMove.promise;
				return new Response(null, { status: 204 });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		page.setDefaultTimeout(15_000);
		await page.goto(`${server.url}workspace/graph?graph=graph-a`, { waitUntil: "domcontentloaded", timeout: 30_000 });
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText("Home", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Move Graph Alpha" });
		const ops = dialog.getByRole("menuitem", { name: "Operations" });
		await ops.waitFor();
		await ops.click();
		const openFolder = dialog.getByRole("button", { name: "Open folder", exact: true });
		await openFolder.waitFor();
		const beforeCount = childRequests.length;
		await dialog.getByRole("button", { name: "Move here", exact: true }).click();
		await moveStarted.promise;
		expect(await openFolder.isDisabled()).toBe(true);
		expect(await ops.getAttribute("aria-disabled")).toBe("true");
		const crumb = dialog.getByText("Foundry", { exact: true });
		expect(await crumb.getAttribute("class")).toContain("bp6-disabled");
		expect(await crumb.getAttribute("href")).toBeNull();
		expect(childRequests.length).toBe(beforeCount);
		expect(await ops.isVisible()).toBe(true);
		releaseMove.resolve();
		await dialog.waitFor({ state: "hidden" });
	} finally {
		releaseMove.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("FileBar clears a rename error alert when navigating to another saved file", async () => {
	const { js, css } = await buildShell();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/graphs/graph-a") return Response.json({ id: "graph-a", title: "Graph Alpha", nodes: [], edges: [] });
			if (path === "/gotham/api/v1/graphs/graph-b") return Response.json({ id: "graph-b", title: "Graph Beta", nodes: [], edges: [] });
			if (path === "/compass/api/resources/graph-a") return Response.json({ rid: "graph-a", name: "Graph Alpha", type: "otgraph-otgraph", namedAncestors: [foundry, home, { rid: "graph-a", name: "Graph Alpha" }] });
			if (path === "/compass/api/resources/graph-b") return Response.json({ rid: "graph-b", name: "Graph Beta", type: "otgraph-otgraph", namedAncestors: [foundry, home, { rid: "graph-b", name: "Graph Beta" }] });
			if (path === "/compass/api/resources/graph-a/name") return new Response("Conflict", { status: 409 });
			if (path.startsWith("/gotham/api/") || path.startsWith("/compass/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		page.setDefaultTimeout(15_000);
		await page.goto(`${server.url}workspace/graph?graph=graph-a`, { waitUntil: "domcontentloaded", timeout: 30_000 });
		await page.locator(".gx-artifact-title", { hasText: "Graph Alpha" }).waitFor();
		await page.locator(".gx-bar-artifact .bp6-editable-text").click();
		const titleInput = page.getByLabel("Title", { exact: true });
		await titleInput.fill("Duplicate name");
		await titleInput.press("Enter");
		const error = page.locator(".gx-bar-artifact .gx-file-error");
		await error.waitFor();
		expect(await error.getAttribute("role")).toBe("alert");
		expect(await error.innerText()).toBe("An item with this name already exists here");
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph?graph=graph-b");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-artifact-title", { hasText: "Graph Beta" }).waitFor();
		expect(await page.locator(".gx-bar-artifact .gx-file-error").count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
