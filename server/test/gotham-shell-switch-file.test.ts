import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("switching apps never presents the previous file in the new app bar", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const moveStarted = Promise.withResolvers<unknown>();
	const releaseMove = Promise.withResolvers<void>();
	const unmountedMoveStarted = Promise.withResolvers<void>();
	const releaseUnmountedMove = Promise.withResolvers<void>();
	let moveRequests = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === "/gotham/api/v1/graphs/detail-graph") return Response.json({ id: "detail-graph", title: "Detail review", nodes: [], edges: [] });
			if (path === "/gotham/api/v1/graphs/second-graph") return Response.json({ id: "second-graph", title: "Second review", nodes: [], edges: [] });
			if (path === "/compass/api/resources/move") {
				moveRequests++;
				moveStarted.resolve(await request.json());
				if (moveRequests === 3) {
					unmountedMoveStarted.resolve();
					await releaseUnmountedMove.promise;
				} else await releaseMove.promise;
				return new Response(null, { status: 204 });
			}
			if (path === "/compass/api/search") return Response.json([{ result: { rid: "second-graph", name: "Second review", type: "otgraph-otgraph", path: "/Home/Second review" } }]);
			if (path === "/compass/api/resources/second-graph") return Response.json({ rid: "second-graph", name: "Second review", namedAncestors: [{ rid: "ri.compass.main.folder.home", name: "Home" }, { rid: "second-graph", name: "Second review" }] });
			if (path === "/compass/api/resources/detail-graph") return Response.json({ rid: "detail-graph", name: "Detail review", namedAncestors: [{ rid: "ri.compass.main.folder.home", name: "Home" }, { rid: "detail-graph", name: "Detail review" }] });
			if (path === "/compass/api/roles") return Response.json({ resourceRolesResultMap: { "detail-graph": { grants: [{ role: "compass:view", principal: { type: "EVERYONE" } }] } } });
			if (path === "/compass/api/folders/ri.compass.main.folder.home/children") return Response.json({ values: [] });
			if (path === "/compass/api/resources/ri.compass.main.folder.home") return Response.json({ rid: "ri.compass.main.folder.home", name: "Home", type: "folder", namedAncestors: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		await page.getByRole("navigation", { name: "Location in Compass" }).getByText("Home").waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-bar-share")?.textContent?.trim() === "Share 1");
		await page.evaluate(() => {
			(window as unknown as { __firstChat?: unknown }).__firstChat = undefined;
			const watch = new MutationObserver(() => {
				const bar = document.querySelector(".gx-bar-chat");
				if (!bar) return;
				(window as unknown as { __firstChat?: unknown }).__firstChat = { title: bar.querySelector(".gx-artifact-title")?.textContent?.trim(), editable: !!bar.querySelector(".gx-artifact-title input"), breadcrumbs: !!bar.querySelector('[aria-label="Location in Compass"]'), share: bar.querySelector(".gx-bar-share")?.textContent?.trim() };
				watch.disconnect();
			});
			const root = document.getElementById("root");
			if (root) watch.observe(root, { subtree: true, attributes: true, childList: true });
		});
		await page.getByRole("button", { name: "Open applications" }).click();
		await page.getByRole("menuitem", { name: "Chat", exact: true }).click();
		await page.locator(".gx-bar-chat").waitFor();
		const first = await page.evaluate(() => (window as unknown as { __firstChat?: { title: string; editable: boolean; breadcrumbs: boolean; share: string } }).__firstChat);
		expect(first).toBeDefined();
		if (!first) throw new Error("No first Chat bar render captured");
		expect(first.title).not.toBe("Detail review");
		expect(first.editable).toBe(false);
		expect(first.breadcrumbs).toBe(false);
		expect(first.share).not.toBe("Share 1");
		await page.goBack();
		await page.locator(".gx-bar-graph").waitFor();
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
		await page.getByRole("dialog", { name: "Move Detail review" }).waitFor();
		await page.goForward();
		await page.locator(".gx-bar-chat").waitFor();
		await page.goBack();
		await page.locator(".gx-bar-graph").waitFor();
		expect(await page.getByRole("dialog", { name: "Move Detail review" }).count()).toBe(0);
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Detail review");
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Open…", exact: true }).click();
		await page.getByRole("dialog").getByRole("menuitem", { name: /Second review/ }).click();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Second review");
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Move…", exact: true }).click();
		await page.getByRole("dialog", { name: "Move Second review" }).waitFor();
		await page.goBack();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Detail review");
		expect(await page.getByRole("dialog", { name: "Move Detail review" }).count()).toBe(0);
		await page.goForward();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Second review");
		await page.getByRole("dialog", { name: "Move Second review" }).waitFor({ state: "detached" });
		expect(await page.getByRole("dialog", { name: "Move Second review" }).count()).toBe(0);
		await page.evaluate(() => {
			document.body.dataset.saveCommands = "0";
			window.addEventListener("gotham:command", (event) => {
				if ((event as CustomEvent<string>).detail === "save") document.body.dataset.saveCommands = String(Number(document.body.dataset.saveCommands) + 1);
			});
			const fetchOriginal = window.fetch;
			window.fetch = async (input, init) => {
				const response = await fetchOriginal(input, init);
				if (input === "/compass/api/resources/move") setTimeout(() => { document.body.dataset.moveCompleted = "true"; }, 0);
				return response;
			};
		});
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save to…", exact: true }).click();
		await page.getByRole("button", { name: "Save here", exact: true }).click();
		expect(await moveStarted.promise).toMatchObject({ resourceRids: ["second-graph"] });
		await page.goBack();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent?.trim() === "Detail review");
		await page.getByRole("dialog").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Open…", exact: true }).click();
		const openDialog = page.getByRole("dialog", { name: /^Open / });
		await openDialog.getByRole("menuitem", { name: /Second review/ }).waitFor();
		releaseMove.resolve();
		await page.waitForFunction(() => document.body.dataset.moveCompleted === "true");
		expect(await page.locator("body").getAttribute("data-save-commands")).toBe("0");
		await openDialog.waitFor({ state: "visible" });
		await page.keyboard.press("Escape");
		await openDialog.waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save to…", exact: true }).click();
		await page.getByRole("button", { name: "Save here", exact: true }).click();
		await page.waitForFunction(() => document.body.dataset.saveCommands === "1");
		expect(await page.locator("body").getAttribute("data-save-commands")).toBe("1");
		await page.getByRole("dialog").waitFor({ state: "detached" });
		await page.evaluate(() => { document.body.dataset.moveCompleted = "false"; });
		await page.getByRole("button", { name: "Artifact actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save to…", exact: true }).click();
		await page.getByRole("button", { name: "Save here", exact: true }).click();
		await unmountedMoveStarted.promise;
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/gothamChatApp");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.locator(".gx-bar-chat").waitFor();
		releaseUnmountedMove.resolve();
		await page.waitForFunction(() => document.body.dataset.moveCompleted === "true");
		expect(await page.locator("body").getAttribute("data-save-commands")).toBe("1");
	} finally {
		releaseMove.resolve();
		releaseUnmountedMove.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
