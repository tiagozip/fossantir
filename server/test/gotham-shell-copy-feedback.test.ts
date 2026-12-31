import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("the bar copy link icon and quick actions copy link report the result on the share button", async () => {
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
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/app.css") return new Response(`${blueprint}\n${select}\n${own}`, { headers: { "content-type": "text/css; charset=utf-8" } });
			if (path === "/gotham/api/settings") return Response.json({ product: "gotham", admin: true, apps: {}, defaults: {} });
			if (path.endsWith("/prefs")) return Response.json({ stars: [] });
			if (path.startsWith("/gotham/api/") || path.startsWith("/api/v2/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root"></div><script src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage();
		await page.addInitScript(() => {
			const state = { copies: 0, deny: false, text: "" };
			const seen: string[] = [];
			Object.assign(window, { clip: state, seen });
			new MutationObserver(() => {
				const text = document.querySelector(".gx-bar-share")?.textContent ?? "";
				if (seen.at(-1) !== text) seen.push(text);
			}).observe(document, { subtree: true, childList: true, characterData: true });
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (text: string) => { state.copies++; state.text = text; return state.deny ? Promise.reject(new Error("denied")) : Promise.resolve(); } } });
		});
		await page.goto(`${server.url}workspace/graph`);
		const share = page.locator(".gx-bar-share");
		await share.waitFor();
		expect(await share.innerText()).toBe("Share");
		await page.getByRole("button", { name: "Copy link", exact: true }).click();
		await page.waitForFunction(() => (window as unknown as { seen: string[] }).seen.includes("Link copied"));
		expect(await page.evaluate(() => (window as unknown as { clip: { copies: number; text: string } }).clip.text)).toBe(page.url());
		await page.waitForFunction(() => document.querySelector(".gx-bar-share")?.textContent === "Share");
		await page.evaluate(() => {
			(window as unknown as { clip: { deny: boolean } }).clip.deny = true;
		});
		await page.getByRole("button", { name: "Quick actions" }).click();
		await page.getByRole("menuitem", { name: "Copy link", exact: true }).click();
		await page.waitForFunction(() => (window as unknown as { seen: string[] }).seen.includes("Could not copy"));
		expect(await page.evaluate(() => (window as unknown as { clip: { copies: number } }).clip.copies)).toBe(2);
		await page.waitForFunction(() => document.querySelector(".gx-bar-share")?.textContent === "Share");
		await page.evaluate(() => {
			(window as unknown as { clip: { deny: boolean } }).clip.deny = false;
			(window as unknown as { seen: string[] }).seen.length = 0;
		});
		await page.getByRole("button", { name: "Edit", exact: true }).click();
		await page.getByRole("menuitem", { name: "Copy link", exact: true }).click();
		await page.waitForFunction(() => (window as unknown as { seen: string[] }).seen.includes("Link copied"));
		expect(await page.evaluate(() => (window as unknown as { clip: { copies: number } }).clip.copies)).toBe(3);
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 600_000);
