import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("moves focus into the type picker when kinds arrive after it opened", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const release = Promise.withResolvers<void>();
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") { await release.promise; return Response.json({ data: [{ id: "one", title: "Entity one", body: "Body", annotations: [] }] }); }
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`, { waitUntil: "domcontentloaded" });
		const trigger = page.getByRole("button", { name: "Pick types" });
		await trigger.focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "No types available" }).waitFor();
		await page.waitForTimeout(400);
		expect(await page.evaluate(() => document.activeElement?.classList.contains("bp6-overlay-start-focus-trap") ?? false)).toBe(true);
		release.resolve();
		const item = page.getByRole("menuitemcheckbox", { name: "Document" });
		await item.waitFor();
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemcheckbox");
		expect(await item.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
