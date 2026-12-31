import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the reader tab strip unclipped when a frame alert renders at 320x160", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	const blueprint = Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url));
	const gotham = Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const annotations = Array.from({ length: 20 }, (_, index) => ({ id: `tag${index}`, start: 0, end: 4, text: "Body", links: [{ type: "Supplier", pk: `s${index}`, title: `Supplier ${index}` }] }));
	const server = Bun.serve({
		port: 0,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(blueprint, { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(gotham, { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "document", title: "Supplier report", body: "Body\n".repeat(40), annotations }] });
			if (path === "/gotham/api/v1/documents/document") return new Response("Unavailable", { status: 500 });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 160 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.locator(".gx-br-objhead").waitFor();
		await page.locator(".gx-br-cols").evaluate((element) => {
			element.scrollLeft = element.scrollWidth;
		});
		await page.locator(".gx-br-objhead").getByRole("button", { name: "Actions", exact: true }).click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).click();
		await page.getByRole("alert").waitFor();
		const metrics = await page.evaluate(() => {
			const frame = document.querySelector<HTMLElement>(".gx-br-frame");
			const tabs = document.querySelector<HTMLElement>(".gx-br-tabs");
			const pane = document.querySelector<HTMLElement>(".gx-br-pane");
			if (!frame || !tabs || !pane) throw new Error("Missing reader frame elements");
			return {
				frameClientHeight: frame.clientHeight,
				frameScrollHeight: frame.scrollHeight,
				tabsHeight: Math.round(tabs.getBoundingClientRect().height),
				tabsClientHeight: tabs.clientHeight,
				tabsScrollHeight: tabs.scrollHeight,
				paneHeight: Math.round(pane.getBoundingClientRect().height),
			};
		});
		expect(metrics.tabsHeight).toBe(21);
		expect(metrics.tabsScrollHeight).toBe(metrics.tabsClientHeight);
		expect(metrics.frameScrollHeight).toBeLessThanOrEqual(metrics.frameClientHeight);
		expect(metrics.paneHeight).toBeGreaterThan(20);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 60_000);
