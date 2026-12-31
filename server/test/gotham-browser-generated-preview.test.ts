import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("renders actual object property rows without splitting multiline values", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [
				{ id: "saved", title: "Local document", body: "Document body", annotations: [] },
				{ id: "source", title: "A source organization", source: "organization/1", body: "Name: A source organization\nDescription: A description\nwith two lines\nAddress: The next real property", annotations: [] },
			] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "organization", displayName: "Organization", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, description: { displayName: "Description", dataType: { type: "string" } }, address: { displayName: "Address", dataType: { type: "string" } } } }] });
			if (path === "/api/v2/ontologies/fossantir/objects/organization") return Response.json({ data: [{ __apiName: "organization", __primaryKey: "1", name: "A source organization", description: "A description\nwith two lines", address: "The next real property" }] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const result = page.locator(".gx-br-result").filter({ hasText: "A source organization" });
		await result.waitFor();
		expect(await result.locator(".gx-br-prop").allTextContents()).toEqual(["DescriptionA description with two lines", "AddressThe next real property"]);
		expect(await result.locator(".gx-br-result-title").textContent()).toBe("A source organization");
		expect(await result.count()).toBe(1);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
