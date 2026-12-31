import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const foundry = { rid: "ri.compass.main.folder.0", name: "Foundry" };
const home = { rid: "ri.compass.main.folder.home", name: "Home" };
const project = { rid: "ri.compass.main.project.start", name: "Starting project", type: "project" };
const graph = { rid: "fixture-graph", name: "Harbor review", type: "otgraph-otgraph" };

test.each(["success", "failure"] as const)("Move keeps the newest folder after an older browse %s", async (outcome) => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const moves: unknown[] = [];
	const moveStarted = Promise.withResolvers<void>();
	const releaseMove = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/compass/api/resources/move") {
				moves.push(await request.json());
				moveStarted.resolve();
				await releaseMove.promise;
				return new Response(null, { status: 204 });
			}
			if (path === `/compass/api/resources/${graph.rid}`) return Response.json({ ...graph, namedAncestors: [foundry, home, project, graph] });
			if (path === `/compass/api/resources/${project.rid}`) return Response.json({ ...project, namedAncestors: [foundry, home, project] });
			if (path === `/compass/api/resources/${home.rid}`) return Response.json({ ...home, type: "folder", namedAncestors: [foundry, home] });
			if (path === `/compass/api/resources/${foundry.rid}`) return Response.json({ ...foundry, type: "folder", namedAncestors: [foundry] });
			if (path.includes("/children")) return Response.json({ values: path.includes(foundry.rid) ? [{ ...home, name: "Root child", type: "folder" }, project] : [] });
			if (path === `/gotham/api/v1/graphs/${graph.rid}`) return Response.json({ id: graph.rid, title: graph.name, nodes: [], edges: [] });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	const homeStarted = Promise.withResolvers<void>();
	const releaseHome = Promise.withResolvers<void>();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		const homeChildren = `**/compass/api/folders/${home.rid}/children?*`;
		await page.route(homeChildren, async (route) => {
			homeStarted.resolve();
			await releaseHome.promise;
			if (outcome === "failure") {
				await route.fulfill({ status: 503, contentType: "application/json", body: "{}" });
				return;
			}
			await route.continue();
		});
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar").waitFor();
		await page.evaluate((rid) => {
			history.pushState(null, "", `/workspace/graph?graph=${rid}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, graph.rid);
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText(project.name, { exact: true }).waitFor();
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: `Move ${graph.name}` });
		const action = dialog.getByRole("button", { name: "Move here" });
		await dialog.getByText("No folders here").waitFor();
		const crumb = dialog.getByText("Home", { exact: true });
		await crumb.focus();
		for (const legacy of [false, true]) {
			const allowed = await crumb.evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(allowed).toBe(true);
		}
		await dialog.getByRole("button", { name: "Cancel", exact: true }).focus();
		for (const legacy of [false, true]) {
			const allowed = await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((node, legacy) => node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), legacy);
			expect(allowed).toBe(true);
		}
		await crumb.focus();
		await page.keyboard.press("Enter");
		await homeStarted.promise;
		expect(await action.isDisabled()).toBe(true);
		await dialog.getByText("Foundry", { exact: true }).click();
		await dialog.getByRole("menuitem", { name: "Root child" }).waitFor();
		const arrived = page.waitForResponse((response) => response.url().includes(`/folders/${home.rid}/children`));
		releaseHome.resolve();
		await (await arrived).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await dialog.getByRole("menuitem", { name: "Root child" }).isVisible()).toBe(true);
		expect(await dialog.locator(".gx-file-error").count()).toBe(0);
		if (outcome === "success") {
			const first = dialog.getByRole("menuitem", { name: "Root child" });
			const last = dialog.getByRole("menuitem", { name: project.name });
			await first.focus();
			await page.keyboard.press("End");
			expect(await last.evaluate((el) => el === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowDown");
			expect(await first.evaluate((el) => el === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowUp");
			expect(await last.evaluate((el) => el === document.activeElement)).toBe(true);
			await page.keyboard.press("Home");
			expect(await first.evaluate((el) => el === document.activeElement)).toBe(true);
			await page.keyboard.press("ArrowDown");
			await page.keyboard.press("Enter");
			expect(await last.getAttribute("class")).toContain("bp6-active");
			await dialog.getByRole("button", { name: "Open folder", exact: true }).focus();
			await page.keyboard.press("Enter");
			await dialog.getByText("No folders here").waitFor();
			expect(await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		}
		await action.click();
		await moveStarted.promise;
		expect(await dialog.getByRole("button", { name: "Cancel", exact: true }).isDisabled()).toBe(true);
		await page.keyboard.press("Escape");
		expect(await dialog.isVisible()).toBe(true);
		releaseMove.resolve();
		await dialog.waitFor({ state: "hidden" });
		expect(moves).toEqual([{ destinationRid: outcome === "success" ? project.rid : foundry.rid, resourceRids: [graph.rid] }]);
	} finally {
		releaseMove.resolve();
		releaseHome.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Move picker recovers from a failed folder browse with Retry", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const moves: unknown[] = [];
	let attempts = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/compass/api/resources/move") {
				moves.push(await request.json());
				return new Response(null, { status: 204 });
			}
			if (path === `/compass/api/resources/${graph.rid}`) return Response.json({ ...graph, namedAncestors: [foundry, home, project, graph] });
			if (path === `/compass/api/resources/${project.rid}`) return Response.json({ ...project, namedAncestors: [foundry, home, project] });
			if (path === `/compass/api/folders/${project.rid}/children`) {
				attempts++;
				if (attempts === 1) return new Response("{}", { status: 503 });
				return Response.json({ values: [] });
			}
			if (path === `/gotham/api/v1/graphs/${graph.rid}`) return Response.json({ id: graph.rid, title: graph.name, nodes: [], edges: [] });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar").waitFor();
		await page.evaluate((rid) => {
			history.pushState(null, "", `/workspace/graph?graph=${rid}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, graph.rid);
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText(project.name, { exact: true }).waitFor();
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: `Move ${graph.name}` });
		const action = dialog.getByRole("button", { name: "Move here" });
		await dialog.getByText("Compass returned 503").waitFor();
		expect(await action.isDisabled()).toBe(true);
		const retry = dialog.getByRole("button", { name: "Retry", exact: true });
		await retry.waitFor({ timeout: 2_000 });
		await retry.press("Enter");
		await dialog.getByText("No folders here").waitFor();
		expect(await dialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await action.isDisabled()).toBe(false);
		expect(await dialog.getByText("Compass returned 503").count()).toBe(0);
		await action.click();
		await dialog.waitFor({ state: "hidden" });
		expect(moves).toEqual([{ destinationRid: project.rid, resourceRids: [graph.rid] }]);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Move action failure restores focus for keyboard retry", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const moves: unknown[] = [];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/compass/api/resources/move") {
				moves.push(await request.json());
				return moves.length === 1 ? new Response("Failed", { status: 503 }) : new Response(null, { status: 204 });
			}
			if (path === `/compass/api/resources/${graph.rid}`) return Response.json({ ...graph, namedAncestors: [foundry, home, project, graph] });
			if (path === `/compass/api/resources/${project.rid}`) return Response.json({ ...project, namedAncestors: [foundry, home, project] });
			if (path === `/compass/api/folders/${project.rid}/children`) return Response.json({ values: [] });
			if (path === `/gotham/api/v1/graphs/${graph.rid}`) return Response.json({ id: graph.rid, title: graph.name, nodes: [], edges: [] });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.locator(".gx-bar").waitFor();
		await page.evaluate((rid) => {
			history.pushState(null, "", `/workspace/graph?graph=${rid}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, graph.rid);
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText(project.name, { exact: true }).waitFor();
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: `Move ${graph.name}` });
		const action = dialog.getByRole("button", { name: "Move here" });
		await dialog.getByText("No folders here").waitFor();
		await action.focus();
		await page.keyboard.press("Enter");
		await dialog.getByText("Compass returned 503").waitFor();
		expect(await action.isDisabled()).toBe(false);
		expect(await action.evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Enter");
		await dialog.waitFor({ state: "hidden" });
		expect(moves).toHaveLength(2);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
