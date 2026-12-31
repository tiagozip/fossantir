import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps linked annotation chip text readable on hover, press and keyboard focus", async () => {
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
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "doc", title: "Sample", body: "Text", annotations: [{ id: "ann", start: 0, end: 4, text: "Text", links: [{ type: "entity", pk: "one", title: "Linked entity" }] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const chip = page.locator(".gx-br-tags .bp6-tag");
		await chip.waitFor();
		await chip.hover();
		expect(await chip.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		await page.mouse.down();
		expect(await chip.evaluate((element) => element.matches(":active"))).toBe(true);
		expect(await chip.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		await page.mouse.move(0, 0);
		await page.mouse.up();
		await page.keyboard.press("Tab");
		await chip.focus();
		expect(await chip.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		expect(await chip.evaluate((element) => getComputedStyle(element).color)).toBe("rgb(28, 33, 39)");
		expect(await chip.textContent()).toContain("Linked entity");
	} finally {
		await browser.close();
		server.stop(true);
	}
});
