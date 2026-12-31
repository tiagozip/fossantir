import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("Account settings switches apps in place and preserves browser Back", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	let documents = 0;
	let graphEnabled = true;
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: { graph: { enabled: graphEnabled } }, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			if (path.startsWith("/workspace/")) documents++;
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		await page.getByRole("button", { name: "Account", exact: true }).click();
		await page.getByRole("menuitem", { name: "Gotham settings" }).click();
		await page.waitForURL("**/workspace/gotham-settings");
		expect(documents).toBe(1);
		expect(await page.locator(".gx-bar-settings").count()).toBe(1);
		await page.goBack();
		await page.waitForURL("**/workspace/graph");
		expect(documents).toBe(1);
		expect(await page.locator(".gx-bar-graph").count()).toBe(1);

		graphEnabled = false;
		await page.evaluate(() => {
			dispatchEvent(new CustomEvent("gotham:settings", { detail: { product: "gotham", admin: true, apps: { graph: { enabled: false } }, defaults: {} } }));
		});
		const disabledAction = page.locator(".gx-disabled-app").getByRole("button", { name: "Gotham settings", exact: true });
		await disabledAction.waitFor();
		const [settingsTab] = await Promise.all([
			page.context().waitForEvent("page"),
			disabledAction.click({ modifiers: ["Control"] }),
		]);
		await settingsTab.locator(".gx-bar-settings").waitFor();
		expect(documents).toBe(2);
		await settingsTab.close();
		await disabledAction.click();
		await page.waitForURL("**/workspace/gotham-settings");
		expect(documents).toBe(2);
		expect(await page.locator(".gx-bar-settings").count()).toBe(1);
		await page.goBack();
		await page.waitForURL("**/workspace/graph");
		expect(documents).toBe(2);
		await page.getByText("This app is turned off").waitFor();
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
