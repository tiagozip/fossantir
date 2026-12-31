import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("a linked object chip in the Tags tab carries the same dossier object link as the Links tab", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const link = { type: "Supplier", pk: "north/south & co", title: "North South" };
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Review", body: "North delivered.", annotations: [{ id: "a1", start: 0, end: 5, text: "North", links: [link] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 600 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("tab", { name: /^Tags/ }).click();
		const chip = page.locator(".gx-br-tags .bp6-tag", { hasText: "North South" });
		await chip.waitFor();
		const dragged = await chip.evaluate((tag) => {
			const transfer = new DataTransfer();
			tag.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: transfer }));
			return { draggable: (tag as HTMLElement).draggable, uri: transfer.getData("text/uri-list"), text: transfer.getData("text/plain") };
		});
		expect(dragged.draggable).toBe(true);
		expect(dragged.text).toBe("North South");
		const url = new URL(dragged.uri);
		expect(url.pathname).toBe("/workspace/dossier");
		expect(url.searchParams.get("object")).toBe("Supplier/north/south & co");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
