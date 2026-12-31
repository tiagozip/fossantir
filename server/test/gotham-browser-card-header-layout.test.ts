import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains compact card titles and link summaries at desktop and narrow widths", async () => {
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
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Report", body: "Document text", annotations: [{ id: "ann", start: 0, end: 8, text: "Document", links: [{ type: "organization", pk: "one", title: "Organization one" }, { type: "organization", pk: "two", title: "Organization two" }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-card-sum").waitFor();
		for (const width of [1171, 768, 640, 320]) {
			await page.setViewportSize({ width, height: 615 });
			const headers = await page.locator(".gx-br-card-head").evaluateAll((elements) => elements.map((header) => {
				const title = header.querySelector<HTMLElement>(".gx-br-card-title");
				const sum = header.querySelector<HTMLElement>(".gx-br-card-sum");
				const button = header.querySelector<HTMLElement>("button");
				const bounds = header.getBoundingClientRect();
				return { width: header.clientWidth, scrollWidth: header.scrollWidth, height: header.clientHeight, scrollHeight: header.scrollHeight, titleRight: title?.getBoundingClientRect().right, right: bounds.right, sumHeight: sum?.getBoundingClientRect().height, sumTitle: sum?.title, buttonRight: button?.getBoundingClientRect().right };
			}));
			for (const header of headers) {
				expect(header.scrollWidth).toBeLessThanOrEqual(header.width);
				expect(header.scrollHeight).toBeLessThanOrEqual(header.height);
				expect(header.titleRight ?? 0).toBeLessThanOrEqual(header.right);
				if (header.sumHeight) {
					expect(header.sumHeight).toBeLessThan(20);
					expect(header.sumTitle).toBe("2 objects, 1 tag");
				}
				if (header.buttonRight) expect(header.buttonRight).toBeLessThanOrEqual(header.right);
			}
		}
	} finally {
		await browser.close();
		server.stop(true);
	}
});
