import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const person = { __apiName: "person", __primaryKey: "p1", name: "Ada Stone", role: "Analyst" };
const org = { __apiName: "org", __primaryKey: "north/desk & co", name: "North Desk" };

test("a linked object in the profile Links card drags out as a dossier object link", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const personType = { apiName: "person", displayName: "Person", primaryKey: "id", titleProperty: "name", properties: { id: { displayName: "Id", dataType: { type: "string" } }, name: { displayName: "Full name", dataType: { type: "string" } }, role: { displayName: "Job role", dataType: { type: "string" } } } };
	const orgType = { apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript; charset=utf-8" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [personType, orgType] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes/person/outgoingLinkTypes") return Response.json({ data: [{ apiName: "employer", displayName: "Employer", objectTypeApiName: "org", cardinality: "ONE" }] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1/links/employer") return Response.json({ data: [org] });
			if (path === "/api/v2/ontologies/fossantir/objects/person/p1") return Response.json(person);
			if (path.startsWith("/api/v2/ontologies/fossantir/objects/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html; charset=utf-8" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser?object=person/p1`);
		const link = page.locator(".gx-br-profile-links .gx-br-objlink", { hasText: "North Desk" });
		await link.waitFor();
		const dragged = await link.evaluate((button) => {
			const transfer = new DataTransfer();
			button.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
			return { draggable: (button as HTMLElement).draggable, uri: transfer.getData("text/uri-list"), text: transfer.getData("text/plain") };
		});
		expect(dragged.draggable).toBe(true);
		expect(dragged.text).toBe("North Desk");
		const url = new URL(dragged.uri);
		expect(url.pathname).toBe("/workspace/dossier");
		expect(url.searchParams.get("object")).toBe("org/north/desk & co");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
