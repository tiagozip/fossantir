import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("delayed workspace defaults preserve an explicit map command", async () => {
	const build = await Bun.build({
		entrypoints: ["web/gotham/main.tsx"], target: "browser", format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
		plugins: [{ name: "omit-map", setup(builder) {
			builder.onResolve({ filter: /^\.\/map-view$/ }, () => ({ path: "map", namespace: "fixture" }));
			builder.onLoad({ filter: /^map$/, namespace: "fixture" }, () => ({ contents: "export const MapView = () => null;", loader: "js" }));
		} }],
	});
	expect(build.success).toBe(true);
	const js = await build.outputs.find(item => item.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing bundle");
	const browser = await chromium.launch();
	try {
		for (const command of [undefined, "globe", "search", "create-object"] as const) {
			const context = await browser.newContext();
			const page = await context.newPage();
			let release: (() => void) | undefined;
			const settings = new Promise<void>(resolve => { release = resolve; });
			await page.route("**/*", async route => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/gaiaHomeApp") return route.fulfill({ contentType: "text/html", body: '<!doctype html><div id="root"></div><script src="/app.js"></script>' });
				if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: js });
				if (path === "/gotham/api/settings") {
					await settings;
					return route.fulfill({ json: { product: "gotham", apps: { gaia: { enabled: true } }, defaults: { gaiaMode: command === "globe" ? "map" : "globe", gaiaBasemap: "dark", workbenchStages: [] } } });
				}
				return route.fulfill({ json: { data: [] } });
			});
			try {
				await page.goto("http://localhost/workspace/gaiaHomeApp?new=1", { waitUntil: "domcontentloaded" });
				await page.locator(".gx-basemap-current").waitFor();
				if (command) await page.evaluate(value => dispatchEvent(new CustomEvent("gotham:command", { detail: value })), command);
				const loaded = page.waitForResponse(response => response.url().endsWith("/gotham/api/settings"));
				release?.();
				await loaded;
				await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
				expect(await page.getByRole("navigation", { name: "Panels", exact: true }).count()).toBe(command === "search" || command === "create-object" ? 0 : 1);
			} finally { release?.(); await context.close(); }
		}
	} finally { await browser.close(); }
}, 240_000);
