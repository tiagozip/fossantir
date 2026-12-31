import { expect, test } from "bun:test";

const { chromium } = await import("playwright");

test("middle click on a linked object in Links and Tags opens it in a new tab", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Alpha", body: "North delivered.", annotations: [{ id: "a1", start: 0, end: 5, text: "North", links: [{ type: "Supplier", pk: "a/b & c", title: "North South" }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.addInitScript(() => {
			const opened: string[] = [];
			(window as unknown as { __opened: string[] }).__opened = opened;
			window.open = ((url?: string | URL) => {
				opened.push(String(url));
				return null;
			}) as typeof window.open;
		});
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const opened = () => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
		const expected = "/workspace/dossier?object=Supplier/a%2Fb%20%26%20c";
		await page.getByRole("tab", { name: /^Links/ }).click();
		const target = page.locator(".gx-br-objlink", { hasText: "North South" });
		await target.waitFor();
		
		await target.click({ button: "middle" });
		expect(await opened()).toEqual([expected]);
		await page.getByRole("tab", { name: /^Tags/ }).click();
		await page.locator(".gx-br-tags .bp6-tag", { hasText: "North South" }).click({ button: "middle" });
		expect(await opened()).toEqual([expected, expected]);
		expect(new URL(page.url()).pathname).toBe("/workspace/browser");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
