import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("releasing a held opening key after escape does not reopen reader actions", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Review", body: "North and South delivered.", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const trigger = page.locator(".browser-reader-actions");
		const menu = page.locator(".gx-br-reader-menu");
		await trigger.waitFor();
		for (const key of [" ", "Enter"]) {
			await trigger.focus();
			await page.keyboard.down(key);
			await menu.waitFor();
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "detached" });
			expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
			await page.keyboard.up(key);
			await page.waitForTimeout(400);
			expect(await menu.count()).toBe(0);
			expect(await page.getByRole("dialog").count()).toBe(0);
			expect(await trigger.evaluate((element) => document.activeElement === element)).toBe(true);
			await page.keyboard.press(key);
			await menu.waitFor();
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "detached" });
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
