import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test.each([
	["Open applications", ".gx-launcher-menu", "Gaia"],
	["Artifact actions", ".gx-artifact-list-frame", "Open…"],
])("composing keys do not navigate or dismiss %s", async (label, selector, itemName) => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		const trigger = page.getByRole("button", { name: label });
		await trigger.focus();
		for (const key of ["Enter", " "]) {
			for (const composingRelease of [true, false]) {
				await trigger.evaluate((node, { key, composingRelease }) => {
					node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: true }));
					node.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, cancelable: true, isComposing: composingRelease }));
				}, { key, composingRelease });
				expect(await trigger.evaluate((node) => node.getAttribute("aria-expanded") === "true" || node.classList.contains("bp6-active"))).toBe(false);
			}
		}
		await page.keyboard.press("Enter");
		expect(await trigger.evaluate((node) => node.getAttribute("aria-expanded") === "true" || node.classList.contains("bp6-active"))).toBe(true);
		await page.keyboard.press("Escape");
		expect(await trigger.evaluate((node) => node.getAttribute("aria-expanded") === "true" || node.classList.contains("bp6-active"))).toBe(false);
		await trigger.focus();
		await page.keyboard.press("Enter");
		const menu = page.locator(selector);
		const first = menu.getByRole("menuitem", { name: itemName, exact: true });
		await first.waitFor();
		await page.waitForFunction((selector) => document.activeElement?.closest(selector), selector);
		await first.focus();
		for (const legacy of [false, true]) {
			for (const key of ["ArrowDown", "Escape", "Tab", "Enter", " "]) {
				await first.evaluate((node, { key, legacy }) => node.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: !legacy, keyCode: legacy ? 229 : 0 })), { key, legacy });
				expect(new URL(page.url()).pathname).toBe("/workspace/graph");
				expect(await page.locator("[role=dialog]").count()).toBe(0);
				expect(await first.evaluate((node) => document.activeElement === node)).toBe(true);
				expect(await trigger.evaluate((node) => node.getAttribute("aria-expanded") === "true" || node.classList.contains("bp6-active"))).toBe(true);
			}
		}
		await page.keyboard.press("Escape");
		expect(await trigger.evaluate((node) => node.getAttribute("aria-expanded") === "true" || node.classList.contains("bp6-active"))).toBe(false);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 60_000);
