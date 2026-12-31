import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("account menu exposes its open state and leaves no closing keyboard trap", async () => {
	const built = await Bun.build({ entrypoints: [join(root, "web/gotham/main.tsx")], target: "browser", format: "iife", minify: true, define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	if (!built.success) throw new Error(built.logs.map((entry) => entry.message).join("\n"));
	const js = await built.outputs.find((entry) => entry.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((entry) => entry.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing Gotham bundle output");
	const blueprint = await Bun.file(join(root, "node_modules/@blueprintjs/core/lib/css/blueprint.css")).text();
	const select = await Bun.file(join(root, "node_modules/@blueprintjs/select/lib/css/blueprint-select.css")).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(`${server.url}workspace/graph`);
		const trigger = page.getByRole("button", { name: "Account", exact: true });
		const menu = page.locator(".gx-account-menu");
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-account-menu"));
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
		expect(await trigger.getAttribute("aria-haspopup")).toBe("menu");
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(true);
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		for (let attempt = 0; attempt < 6; attempt++) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => !!document.activeElement?.closest(".gx-account-menu"));
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-popover"))).toBe(false);
			await menu.waitFor({ state: "detached" });
			expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(false);
		}
		for (const key of ["Tab", "Shift+Tab"]) {
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => !!document.activeElement?.closest(".gx-account-menu"));
			await page.keyboard.press(key);
			await menu.waitFor({ state: "detached" });
			expect(await trigger.getAttribute("aria-expanded")).toBe("false");
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-popover"))).toBe(false);
			expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(false);
		}
		await trigger.focus();
		await page.keyboard.down("Space");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-account-menu"));
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
		await page.keyboard.up("Space");
		await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
		expect(await menu.count()).toBe(0);
		expect(await trigger.evaluate((node) => document.activeElement === node)).toBe(true);
		await page.keyboard.press("Space");
		await page.waitForFunction(() => !!document.activeElement?.closest(".gx-account-menu"));
		expect(await trigger.getAttribute("aria-expanded")).toBe("true");
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
