import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("contains long object property labels and preserves full text on hover", async () => {
	const label = "AnUnbrokenOntologyPropertyDisplayName".repeat(3);
	const value = "A long property value ".repeat(12).trim();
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "organization", displayName: "Organization", primaryKey: "id", titleProperty: "name", properties: { description: { displayName: label, dataType: { type: "string" } } } }] });
			if (path === "/api/v2/ontologies/fossantir/objects/organization") return Response.json({ data: [{ __apiName: "organization", __primaryKey: "1", name: "Source organization", description: value }] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const row = page.locator(".gx-br-result .gx-br-prop").first();
		await row.waitFor();
		const baseline = await page.addStyleTag({ content: "html.bp6-dark body.bp6-dark .gx-br-prop > span:first-child { overflow: visible; text-overflow: clip; white-space: normal }" });
		const before = await row.evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
		expect(before.scroll).toBeGreaterThan(before.client);
		await baseline.evaluate((style) => style.remove());
		const dimensions = await row.evaluate((element) => {
			const label = element.firstElementChild;
			const value = element.lastElementChild;
			if (!(label instanceof HTMLElement) || !(value instanceof HTMLElement)) throw new Error("Missing property cells");
			return { rowWidth: element.clientWidth, rowScroll: element.scrollWidth, labelRight: label.getBoundingClientRect().right, valueLeft: value.getBoundingClientRect().left, labelOverflow: getComputedStyle(label).overflow, labelEllipsis: getComputedStyle(label).textOverflow, valueEllipsis: getComputedStyle(value).textOverflow };
		});
		expect(dimensions.rowScroll).toBeLessThanOrEqual(dimensions.rowWidth);
		expect(dimensions.labelRight).toBeLessThan(dimensions.valueLeft);
		expect(dimensions.labelOverflow).toBe("hidden");
		expect(dimensions.labelEllipsis).toBe("ellipsis");
		expect(dimensions.valueEllipsis).toBe("ellipsis");
		expect(await row.locator(":scope > span").first().getAttribute("title")).toBe(label);
		expect(await row.locator(":scope > span").last().getAttribute("title")).toBe(value);
		expect(await row.locator(":scope > span").first().textContent()).toBe(label);
		expect(await row.locator(":scope > span").last().textContent()).toBe(value);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
