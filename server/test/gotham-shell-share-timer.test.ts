import { expect, test } from "bun:test";
import { join } from "node:path";
import { chromium } from "playwright";

const root = join(import.meta.dir, "../..");

test("repeated share feedback remains visible for the full interval after the latest copy", async () => {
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
			const first = Promise.withResolvers<void>();
			let copies = 0;
			Object.assign(window, { finishFirstCopy: () => first.resolve() });
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => (++copies === 1 ? first.promise.then(() => { throw new Error("denied"); }) : Promise.resolve()) } });
		});
		await page.goto(`${server.url}workspace/graph`);
		const share = page.locator(".gx-bar-share");
		await share.waitFor();
		await page.clock.install();
		await page.clock.pauseAt(Date.now() + 60_000);
		await share.click();
		await share.click();
		await page.getByRole("button", { name: "Link copied" }).waitFor();
		await page.evaluate(() => (window as unknown as { finishFirstCopy: () => void }).finishFirstCopy());
		await page.clock.fastForward(100);
		expect(await share.innerText()).toBe("Link copied");
		await page.clock.fastForward(900);
		expect(await share.innerText()).toBe("Link copied");
		await page.clock.fastForward(900);
		expect(await share.innerText()).toBe("Share");
		await share.click();
		await page.getByRole("button", { name: "Link copied" }).waitFor();
		await page.clock.fastForward(1000);
		await share.click();
		await page.clock.fastForward(900);
		expect(await share.innerText()).toBe("Link copied");
		await page.clock.fastForward(901);
		await page.getByRole("button", { name: "Share", exact: true }).waitFor();
		expect(await share.innerText()).toBe("Share");
	} finally {
		await browser?.close();
		server.stop(true);
	}
}, 240_000);
