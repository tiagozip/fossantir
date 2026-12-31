import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const link = { path: "/public/example", token: "example", createdAt: "2025-01-01T00:00:00Z", publishedAt: "2025-01-01T00:00:00Z", expiresAt: "2025-02-01T00:00:00Z", views: 0 };

const fixture = async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const pending = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const writes: string[] = [];
	const server = Bun.serve({ port: 0, idleTimeout: 60, fetch: async (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
		if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
		if (path.endsWith("/prefs")) return Response.json({ stars: [] });
		if (path.startsWith("/gotham/api/public-links/") && request.method === "GET") return Response.json({ allowed: true, canManage: true, link });
		if (path.startsWith("/gotham/api/public-links/") && (request.method === "POST" || request.method === "DELETE")) {
			writes.push(`${request.method} ${path}`);
			started.resolve();
			await pending.promise;
			return Response.json({ allowed: true, canManage: true, link });
		}
		if (path === "/gotham/api/v1/graphs/detail-graph" || path === "/gotham/api/v1/graphs/next-graph") return Response.json({ id: path.split("/").at(-1), title: "Detail review", nodes: [], edges: [] });
		if (path === "/compass/api/resources/detail-graph" || path === "/compass/api/resources/next-graph") return Response.json({ rid: path.split("/").at(-1), name: "Detail review", type: "otgraph-otgraph", namedAncestors: [] });
		if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	return { server, pending, started, writes: () => writes };
};

test("Share public-link action retains keyboard focus while pending and after completion", async () => {
	const { server, pending, writes } = await fixture();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		await page.getByRole("button", { name: "Share", exact: true }).click();
		const republish = page.getByRole("button", { name: "Republish" });
		await republish.waitFor();
		await republish.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-public-link button[aria-disabled='true']") !== null);
		expect(await republish.getAttribute("aria-disabled")).toBe("true");
		expect(await republish.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Enter");
		expect(writes()).toEqual(["POST /gotham/api/public-links/detail-graph/republish"]);
		pending.resolve();
		await page.getByText("Snapshot republished.").waitFor();
		expect(await republish.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Escape");
		await page.locator(".gx-share-panel").waitFor({ state: "detached" });
		expect(await page.getByRole("button", { name: /Share/ }).evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		pending.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Share public-link switch retains focus while revocation is pending", async () => {
	const { server, pending, started, writes } = await fixture();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		await page.getByRole("button", { name: "Share", exact: true }).click();
		const toggle = page.getByLabel("Anyone with the link can view");
		await toggle.waitFor();
		await toggle.focus();
		await page.keyboard.press("Space");
		await started.promise;
		expect(await toggle.getAttribute("aria-disabled")).toBe("true");
		expect(await toggle.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Space");
		expect(writes()).toEqual(["DELETE /gotham/api/public-links/detail-graph"]);
		pending.resolve();
		await page.waitForFunction(() => document.querySelector(".gx-public-link input[aria-disabled='false']") !== null);
		expect(await toggle.evaluate((node) => document.activeElement === node)).toBe(true);
	} finally {
		pending.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Share public-link copy on an old graph cannot report clipboard feedback on the next graph", async () => {
	const { server, pending } = await fixture();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await page.getByRole("button", { name: "Copy public link" }).waitFor();
		await page.evaluate(() => {
			(window as unknown as { finishCopy?: () => void }).finishCopy = undefined;
			navigator.clipboard.writeText = () => new Promise<void>((resolve) => {
				(window as unknown as { finishCopy?: () => void }).finishCopy = resolve;
			});
		});
		await page.getByRole("button", { name: "Copy public link" }).click();
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/graph?graph=next-graph");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await page.getByRole("button", { name: "Copy public link" }).waitFor();
		await page.evaluate(() => (window as unknown as { finishCopy?: () => void }).finishCopy?.());
		await page.waitForTimeout(100);
		expect(await page.getByText("Public link copied.").count()).toBe(0);
	} finally {
		pending.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("Share public-link completion for an old graph cannot report success on the next graph", async () => {
	const { server, pending, started, writes } = await fixture();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph?graph=detail-graph`);
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await page.getByRole("button", { name: "Republish" }).click();
		await page.waitForFunction(() => document.querySelector(".gx-public-link button[aria-disabled='true']") !== null);
		await started.promise;
		expect(writes()).toEqual(["POST /gotham/api/public-links/detail-graph/republish"]);
		await page.evaluate(() => {
			history.pushState({}, "", "/workspace/graph?graph=next-graph");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.getByRole("button", { name: "Share", exact: true }).click();
		await page.getByRole("button", { name: "Republish" }).waitFor();
		pending.resolve();
		await page.waitForTimeout(100);
		expect(await page.getByText("Snapshot republished.").count()).toBe(0);
		expect(await page.getByRole("button", { name: "Republish" }).getAttribute("aria-disabled")).toBe("false");
	} finally {
		pending.resolve();
		await browser.close();
		server.stop(true);
	}
}, 240_000);
