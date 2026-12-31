import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");
const home = "/workspace/dossier";
const renamePath = "/compass/api/resources/a/name";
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

for (const destination of ["a", "b"] as const) {
	test(`pending Dossier rename after ${destination === "a" ? "A → Home → A" : "A → B"}`, async () => {
		const started = Promise.withResolvers<string>();
		const gate = Promise.withResolvers<void>();
		const names = { a: "Report A", b: "Report B" };
		const bodies = { a: "Body of A", b: "Body of B" };
		const renamed = "Renamed A";
		const server = Bun.serve({
			port: 0,
			async fetch(request) {
				const path = new URL(request.url).pathname;
				if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
				if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
				if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
				if (path.endsWith("/prefs")) return Response.json({ stars: [] });
				if (path === renamePath && request.method === "POST") {
					const { name } = await request.json();
					started.resolve(name);
					await gate.promise;
					names.a = name;
					return Response.json({});
				}
				const rid = path.split("/").at(-1);
				if (rid === "a" || rid === "b") {
					if (path.startsWith("/gotham/api/v1/dossiers/")) {
						return Response.json({ id: rid, title: names[rid], updatedAt: "2026-01-01T00:00:00.000Z", content: [{ type: "p", spans: [{ text: bodies[rid] }] }] });
					}
					if (path.startsWith("/compass/api/resources/")) {
						return Response.json({ rid, name: names[rid], namedAncestors: [{ rid: `${rid}-folder`, name: `Folder ${rid}` }, { rid, name: names[rid] }] });
					}
				}
				if (path.startsWith("/gotham/api/") || path.startsWith("/api/") || path.startsWith("/compass/api/")) return Response.json({ data: [] });
				return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
			},
		});
		let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
		try {
			browser = await chromium.launch();
			const page = await browser.newPage();
			page.setDefaultTimeout(30_000);
			const navigate = (path: string) => page.evaluate((next) => {
				history.pushState(null, "", next);
				dispatchEvent(new PopStateEvent("popstate"));
			}, path);
			const title = page.locator(".gx-artifact-title");
			const outline = page.locator(".gx-ds-outline-title");
			const editor = page.getByLabel("Dossier text", { exact: true });
			const folder = (rid: string) => page.getByRole("link", { name: `Folder ${rid}`, exact: true });
			await page.goto(`${server.url}workspace/dossier?dossier=a`);
			await folder("a").waitFor();
			await title.filter({ hasText: names.a }).click();
			const input = page.getByRole("textbox", { name: "Title", exact: true });
			await input.fill(renamed);
			await input.press("Enter");
			expect(await started.promise).toBe(renamed);

			if (destination === "a") {
				await navigate(home);
				await page.getByRole("heading", { name: "Dossiers", exact: true }).waitFor();
				await folder("a").waitFor({ state: "hidden" });
			}
			await navigate(`${home}?dossier=${destination}`);
			await folder(destination).waitFor();
			const originalTitle = names[destination];
			await outline.filter({ hasText: originalTitle }).waitFor();
			await title.filter({ hasText: originalTitle }).waitFor();
			expect(await editor.textContent()).toBe(bodies[destination]);

			const response = page.waitForResponse((response) => response.url().endsWith(renamePath) && response.request().method() === "POST");
			gate.resolve();
			const completed = await response;
			expect(completed.status()).toBe(200);
			await completed.json();
			expect(names.a).toBe(renamed);
			const expectedTitle = destination === "a" ? renamed : originalTitle;
			if (destination === "a") {
				await page.waitForFunction((name) => document.title === `${name} | Dossier`, expectedTitle, { timeout: 10_000 });
				await title.filter({ hasText: expectedTitle }).waitFor();
			} else {
				await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			}
			expect(await page.title()).toBe(`${expectedTitle} | Dossier`);
			expect(await title.textContent()).toBe(expectedTitle);
			expect(await outline.textContent()).toBe(expectedTitle);
			expect(await editor.textContent()).toBe(bodies[destination]);
		} finally {
			gate.resolve();
			await browser?.close();
			await server.stop(true);
		}
	});
}
