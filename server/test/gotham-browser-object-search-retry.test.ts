import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("returns focus to the annotation object search input when Retry is clicked and recovers on retry", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser assets");
	let searches = 0;
	let fail = true;
	const server = Bun.serve({
		port: 0,
		idleTimeout: 60,
		fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
			if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
			if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
			if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "a", title: "Alpha", body: "North supplier report", annotations: [{ id: "n1", start: 0, end: 5, text: "North", links: [] }] }] });
			if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [{ apiName: "Supplier", displayName: "Supplier", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } }] });
			if (path === "/api/v2/ontologies/fossantir/objects/Supplier") return Response.json({ data: [] });
			if (path === "/api/v2/ontologies/fossantir/objects/Supplier/search") {
				searches++;
				if (fail) return new Response("{}", { status: 503 });
				return Response.json({ data: [{ __apiName: "Supplier", __primaryKey: "s1", name: "North supplier" }] });
			}
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 647 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		await page.getByRole("button", { name: "Tag object" }).click();
		const input = page.getByRole("combobox", { name: "Search objects to link" });
		await input.fill("north");
		const retry = page.locator(".gx-br-object-menu").getByRole("button", { name: "Retry" });
		await retry.waitFor();
		await retry.click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-br-object-menu button").length > 0 && document.activeElement?.getAttribute("aria-label") === "Search objects to link");
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search objects to link");
		await retry.waitFor();
		expect(searches).toBe(2);
		fail = false;
		await retry.click();
		await page.getByRole("option", { name: /North supplier/ }).waitFor();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Search objects to link");
		expect(searches).toBe(3);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
