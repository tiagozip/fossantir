import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("returns focus to the bulk Actions trigger after dismissing a list retry", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const release = Promise.withResolvers<void>();
	let reads = 0;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Alpha", body: "Body", annotations: [] }] });
			if (path === "/gotham/api/v1/lists") { if (++reads === 2) await release.promise; return Response.json({}, { status: 503 }); }
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-result").first().waitFor();
		const actions = page.locator(".gx-br-results-head").getByRole("button", { name: "Actions", exact: true });
		await actions.focus();
		await page.keyboard.press("Enter");
		const item = page.getByRole("menuitem", { name: /^Add \d+ objects? to list$/ });
		await item.focus();
		await page.keyboard.press("Enter");
		const dialog = page.getByRole("dialog", { name: "Add to list" });
		const retry = dialog.getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.querySelector('[aria-disabled="true"]') !== null);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached" });
		await page.waitForTimeout(400);
		expect(await actions.evaluate((element) => document.activeElement === element)).toBe(true);
		expect(reads).toBe(2);
		release.resolve();
		await page.waitForTimeout(150);
		expect(await actions.evaluate((element) => document.activeElement === element)).toBe(true);
	} finally {
		release.resolve();
		await browser.close();
		server.stop(true);
	}
});
