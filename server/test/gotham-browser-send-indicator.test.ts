import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("the send commands carry a trailing indicator and the open commands do not", async () => {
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "alpha", title: "Supplier review", body: "North delivered.", source: "Supplier/north", annotations: [] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
			if (path.startsWith("/api/v2/ontologies/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const result = page.locator(".gx-br-result").first();
		await result.waitFor();
		await result.click({ button: "right" });
		const menu = page.locator(".gx-br-result-menu");
		await menu.locator("[role=menuitem]").first().waitFor();
		const indicator = (name: string) => menu.locator("[role=menuitem]", { hasText: name }).locator(".bp6-menu-item-label svg");
		expect(await indicator("Add to dossier").count()).toBe(1);
		expect(await indicator("Add to graph").count()).toBe(1);
		expect(await indicator("Open in new tab").count()).toBe(0);
		expect(await indicator("Open in new window").count()).toBe(0);
		expect(await indicator("Search using title").count()).toBe(0);
		expect(await indicator("Copy link").count()).toBe(0);
		const menuBox = await menu.locator(".bp6-menu").boundingBox();
		const caretBox = await indicator("Add to dossier").boundingBox();
		if (!menuBox || !caretBox) throw new Error("Missing menu or caret bounds");
		const right = Math.round(caretBox.x + caretBox.width - menuBox.x);
		expect(right).toBeGreaterThan(130);
		expect(right).toBeLessThan(141);
		expect(await menu.locator("[role=menuitem]").allTextContents()).toEqual(["Open in new tab", "Open in new window", "Search using title", "Add to dossier", "Add to graph", "Copy link"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
