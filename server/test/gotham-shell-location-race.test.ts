import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("old saved-file location response cannot replace current breadcrumbs", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const gate = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const renameGate = Promise.withResolvers<void>();
	const firstRenameStarted = Promise.withResolvers<void>();
	const firstRenameGate = Promise.withResolvers<void>();
	let oldGets = 0;
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/v1/graphs/")) return Response.json({ id: path.split("/").at(-1), title: path.split("/").at(-1), nodes: [], edges: [] });
			if (path === "/compass/api/resources/old/name") {
				await renameGate.promise;
				return Response.json({});
			}
			if (path === "/compass/api/resources/new/name") {
				const { name } = await request.json();
				if (name === "First review") {
					firstRenameStarted.resolve();
					await firstRenameGate.promise;
				}
				return Response.json({});
			}
			if (path.startsWith("/compass/api/resources/")) {
				const rid = path.split("/").at(-1);
				if (rid === "old" && ++oldGets === 1) {
					started.resolve();
					await gate.promise;
				}
				return Response.json({ rid, name: rid, namedAncestors: [{ rid: `${rid}-folder`, name: `${rid} folder` }, { rid, name: rid }] });
			}
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.goto(`${server.url}workspace/graph?graph=old`);
		await started.promise;
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph?graph=new");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("link", { name: "new folder", exact: true }).waitFor();
		const response = page.waitForResponse("**/compass/api/resources/old");
		gate.resolve();
		await (await response).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.getByRole("link", { name: "new folder", exact: true }).count()).toBe(1);
		expect(await page.getByRole("link", { name: "old folder", exact: true }).count()).toBe(0);
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph?graph=old");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("link", { name: "old folder", exact: true }).waitFor();
		await page.locator(".gx-artifact-title").click();
		const title = page.getByRole("textbox", { name: "Title", exact: true });
		await title.fill("Renamed old");
		const renamed = page.waitForResponse("**/compass/api/resources/old/name");
		await title.press("Enter");
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph?graph=new");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("link", { name: "new folder", exact: true }).waitFor();
		renameGate.resolve();
		await (await renamed).finished();
		await page.waitForTimeout(250);
		expect(await page.getByRole("link", { name: "new folder", exact: true }).count()).toBe(1);
		expect(await page.getByRole("link", { name: "old folder", exact: true }).count()).toBe(0);
		const rename = async (name: string) => {
			await page.locator(".gx-artifact-title").click();
			await title.fill(name);
			await title.press("Enter");
		};
		await rename("First review");
		await firstRenameStarted.promise;
		await rename("Second review");
		await page.waitForFunction(() => document.title.startsWith("Second review |"));
		const firstRename = page.waitForResponse("**/compass/api/resources/new/name");
		firstRenameGate.resolve();
		await (await firstRename).finished();
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await page.title()).toBe("Second review | Graph");
	} finally {
		firstRenameGate.resolve();
		gate.resolve();
		renameGate.resolve();
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
