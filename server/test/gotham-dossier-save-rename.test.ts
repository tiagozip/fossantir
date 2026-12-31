import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const endpoint = "/gotham/api/v1/dossiers/report";
const renamePath = "/compass/api/resources/report/name";
const content = (text: string) => [{ type: "p", spans: [{ text }] }];
let js: string;
let css: string;

beforeAll(async () => {
	const build = await Bun.build({
		entrypoints: [join(root, "web/gotham/main.tsx")],
		target: "browser",
		format: "iife",
		minify: true,
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const bundle = build.outputs.find((entry) => entry.path.endsWith(".js"));
	const styles = build.outputs.find((entry) => entry.path.endsWith(".css"));
	if (!bundle || !styles) throw new Error("Missing Gotham bundle output");
	js = await bundle.text();
	css = `${await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text()}\n${await styles.text()}`;
});

test("a snapshotted content PUT preserves a newer shell rename without dropping saved metadata or remote titles", async () => {
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const initialAt = "2026-01-01T00:00:00.000Z";
	const savedAt = "2026-01-01T00:00:01.000Z";
	const remoteAt = "2026-01-01T00:00:02.000Z";
	let item = { id: "report", title: "Original report", updatedAt: initialAt, updatedBy: "original", content: content("Base"), objects: ["Person/p1"] };
	let snapshot: typeof item | undefined;
	const patches: Record<string, unknown>[] = [];
	const server = Bun.serve({
		port: 0,
		idleTimeout: 120,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path === renamePath && request.method === "POST") {
				const { name } = await request.json();
				item = { ...item, title: name };
				return Response.json({});
			}
			if (path === endpoint) {
				if (request.method === "PUT") {
					const patch = await request.json();
					patches.push(patch);
					item = { ...item, ...patch, updatedAt: savedAt, updatedBy: "writer" };
					snapshot = structuredClone(item);
					const response = Response.json(snapshot);
					started.resolve();
					await release.promise;
					return response;
				}
				return Response.json(item);
			}
			if (path === "/compass/api/resources/report") return Response.json({ rid: "report", name: item.title, namedAncestors: [{ rid: "folder", name: "Reports" }, { rid: "report", name: item.title }] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		page.setDefaultTimeout(10_000);
		await page.addInitScript(() => {
			const timeout = window.setTimeout.bind(window);
			const interval = window.setInterval.bind(window);
			window.setTimeout = (fn, delay, ...args) => timeout(fn, delay === 600 ? 120_000 : delay, ...args);
			window.setInterval = (fn, delay, ...args) => interval(fn, delay === 3000 ? 120_000 : delay, ...args);
		});
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		const title = page.locator(".gx-artifact-title");
		const outline = page.locator(".gx-ds-outline-title");
		const editor = page.getByLabel("Dossier text", { exact: true });
		await page.getByRole("link", { name: "Reports", exact: true }).waitFor();
		await page.getByRole("button", { name: "Linked objects 1", exact: true }).click();
		await page.getByRole("button", { name: "Unlink object", exact: true }).click();
		await editor.click();
		await editor.press("ControlOrMeta+End");
		await page.keyboard.insertText(" saved");
		await editor.press("ControlOrMeta+s");
		await started.promise;
		expect(patches).toEqual([{ objects: [], content: content("Base saved") }]);
		expect(snapshot?.title).toBe("Original report");

		await title.click();
		const input = page.getByRole("textbox", { name: "Title", exact: true });
		await input.fill("Renamed report");
		const renamed = page.waitForResponse((response) => response.url().endsWith(renamePath) && response.request().method() === "POST");
		await input.press("Enter");
		expect((await renamed).status()).toBe(200);
		await outline.filter({ hasText: "Renamed report" }).waitFor();
		expect(item.title).toBe("Renamed report");
		expect(item.updatedAt).toBe(savedAt);

		release.resolve();
		await page.getByText("Saved", { exact: true }).waitFor();
		const assertTitle = async (expected: string) => {
			expect(await title.textContent()).toBe(expected);
			expect(await outline.textContent()).toBe(expected);
			expect(await page.title()).toBe(`${expected} | Dossier`);
		};
		await assertTitle("Renamed report");
		expect(await editor.textContent()).toBe("Base saved");
		await page.getByRole("button", { name: "Linked objects 0", exact: true }).waitFor();

		const pull = async () => {
			const response = page.waitForResponse((response) => response.url().endsWith(endpoint) && response.request().method() === "GET");
			await page.evaluate(() => dispatchEvent(new Event("focus")));
			await (await response).finished();
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		};
		await pull();
		await assertTitle("Renamed report");
		item = { ...item, title: "Remote report", content: content("Remote body"), objects: ["Person/p2"], updatedAt: remoteAt, updatedBy: "remote" };
		await pull();
		await outline.filter({ hasText: "Remote report" }).waitFor();
		await assertTitle("Remote report");
		expect(await editor.textContent()).toBe("Remote body");
		await page.getByRole("button", { name: "Linked objects 1", exact: true }).waitFor();
	} finally {
		release.resolve();
		await browser?.close();
		await server.stop(true);
	}
});
