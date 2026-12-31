import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("share feedback belongs to the file where the copy began", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const rolesGate = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/v1/graphs/")) {
				const id = path.split("/").at(-1);
				return Response.json({ id, title: id, nodes: [], edges: [] });
			}
			if (path === "/compass/api/roles") {
				const body = (await request.json()) as { rids?: string[] };
				if (body.rids?.includes("old")) return Response.json({ resourceRolesResultMap: { old: { grants: [{ role: "compass:view", principal: { type: "EVERYONE" } }] } } });
				await rolesGate.promise;
				return Response.json({ resourceRolesResultMap: { new: { grants: [] } } });
			}
			if (path.startsWith("/compass/api/resources/")) {
				const rid = path.split("/").at(-1);
				return Response.json({ rid, name: rid, namedAncestors: [] });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const gate = Promise.withResolvers<void>();
			Object.assign(window, { finishCopy: () => gate.resolve() });
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => gate.promise } });
		});
		await page.goto(`${server.url}workspace/graph?graph=old`);
		const share = page.locator(".gx-bar-share");
		await share.waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-bar-share")?.textContent?.trim() === "Share 1");
		await share.click();
		await page.locator(".gx-share-list-frame").getByRole("menuitem", { name: "Copy link", exact: true }).click();
		await page.evaluate(() => {
			(window as unknown as { __firstNew?: string }).__firstNew = undefined;
			const watch = new MutationObserver(() => {
				if (document.querySelector(".gx-artifact-title")?.textContent !== "new") return;
				(window as unknown as { __firstNew?: string }).__firstNew = document.querySelector(".gx-bar-share")?.textContent?.trim();
				watch.disconnect();
			});
			const root = document.getElementById("root");
			if (root) watch.observe(root, { subtree: true, characterData: true, childList: true });
			history.pushState(null, "", "/workspace/graph?graph=new");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent === "new");
		expect(await page.evaluate(() => (window as unknown as { __firstNew?: string }).__firstNew)).toBe("Share");
		rolesGate.resolve();
		await page.evaluate(() => (window as unknown as { finishCopy: () => void }).finishCopy());
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await share.innerText()).toBe("Share");
		const copy = page.locator(".gx-share-list-frame").getByRole("menuitem", { name: "Copy link", exact: true });
		if (!(await copy.isVisible())) await share.click();
		await copy.click();
		await page.getByRole("button", { name: "Link copied" }).waitFor();
		await page.goBack();
		await page.waitForFunction(() => document.querySelector(".gx-artifact-title")?.textContent === "old");
		expect(await share.innerText()).not.toBe("Link copied");
	} finally {
		rolesGate.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
