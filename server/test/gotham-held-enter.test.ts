import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";
import { gothamPaths } from "../../web/gotham/paths";

const root = join(import.meta.dir, "../..");

const triggers = [
	{ app: "graph", name: "Layout", pick: true },
	{ app: "graph", name: "Link style", pick: true },
	{ app: "inbox", name: "Inbox settings", pick: false },
	{ app: "inbox", name: "List actions", pick: false },
	{ app: "logx", name: "All stores", pick: false },
	{ app: "workbench", name: "Add card", pick: false },
	{ app: "browser", name: "New document", pick: false },
	{ app: "dossier", name: "More ways to create", pick: false },
] as const;

test("holding enter while a popover closes never opens it again", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham build output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: { gaiaBasemap: "dark", gaiaMode: "2d" } });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	const failures: string[] = [];
	try {
		const page = await browser.newPage({ viewport: { width: 1400, height: 850 }, reducedMotion: "reduce" });
		page.setDefaultTimeout(60_000);
		const open = page.locator(".bp6-overlay-open :is(.bp6-popover, .bp6-dialog):not(.bp6-tooltip)");
		for (const { app, name, pick } of triggers) {
			await page.goto(`${server.url}workspace/${gothamPaths[app]}`);
			const trigger = page.getByRole("button", { name, exact: true }).first();
			await trigger.waitFor();
			for (const how of pick ? ["Escape", "trigger", "pick"] : ["Escape", "trigger"]) {
				await trigger.focus();
				await page.keyboard.press("Enter");
				await open.first().waitFor();
				await page.waitForTimeout(500);
				if (how === "pick") await open.locator("[role^=menuitem]:not([aria-disabled=true])").first().focus();
				if (how === "trigger") await trigger.focus();
				await page.keyboard.down("Enter");
				if (how !== "pick") await page.keyboard.press("Escape");
				await open.first().waitFor({ state: "detached" });
				await page.waitForTimeout(300);
				for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down("Enter");
				await page.waitForTimeout(300);
				if (await open.count()) failures.push(`${app} ${name} ${how}: opened by a repeat`);
				await page.keyboard.up("Enter");
				await page.waitForTimeout(500);
				if (await open.count()) failures.push(`${app} ${name} ${how}: opened by the release`);
				for (let tries = 0; tries < 3 && (await open.count()); tries++) {
					await page.keyboard.press("Escape");
					await page.waitForTimeout(500);
				}
			}
			await trigger.focus();
			await page.keyboard.press("Enter");
			await open.first().waitFor();
		}
		expect(failures).toEqual([]);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
