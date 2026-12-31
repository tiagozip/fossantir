import { expect, test } from "bun:test";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");

test("keeps the Search keyboard outline visible against the light filters", async () => {
	const built = await Bun.build({ entrypoints: [new URL("./fixtures/browser-link-tooltip.tsx", import.meta.url).pathname], target: "browser", format: "iife" });
	if (!built.success) throw new Error(built.logs.map(String).join("\n"));
	const script = built.outputs.find((output) => output.path.endsWith(".js"));
	const style = built.outputs.find((output) => output.path.endsWith(".css"));
	if (!script || !style) throw new Error("Missing Browser fixture assets");
	const type = { apiName: "Entity", displayName: "Entity", pluralDisplayName: "Entities", primaryKey: "id", titleProperty: "name", properties: { id: { dataType: { type: "string" } }, name: { dataType: { type: "string" } } } };
	const server = Bun.serve({ port: 0, fetch(request) {
		const path = new URL(request.url).pathname;
		if (path === "/fixture.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
		if (path === "/fixture.css") return new Response(style, { headers: { "content-type": "text/css" } });
		if (path === "/blueprint.css") return new Response(Bun.file(new URL("../../node_modules/@blueprintjs/core/lib/css/blueprint.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham.css") return new Response(Bun.file(new URL("../../web/gotham/gotham.css", import.meta.url)), { headers: { "content-type": "text/css" } });
		if (path === "/gotham/api/v1/documents") return Response.json({ data: [{ id: "one", source: "Entity/one", title: "Entity one", body: "Body", annotations: [] }] });
		if (path === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [type] });
		if (path.startsWith("/api/")) return Response.json({ data: [] });
		return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/blueprint.css"><link rel="stylesheet" href="/gotham.css"><link rel="stylesheet" href="/fixture.css"></head><body class="bp6-dark"><div id="root"></div><script src="/fixture.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1171, height: 615 } });
		await page.goto(`http://127.0.0.1:${server.port}/workspace/browser`);
		const search = page.getByRole("button", { name: "Search", exact: true });
		await search.waitFor();
		await page.keyboard.press("Tab");
		await search.focus();
		expect(await search.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
		const paint = () => search.evaluate((element) => {
			const filters = element.closest(".gx-br-filters");
			if (!filters) throw new Error("Missing filters");
			const style = getComputedStyle(element);
			return { color: style.outlineColor, width: style.outlineWidth, offset: style.outlineOffset, background: getComputedStyle(filters).backgroundColor };
		});
		expect(await paint()).toEqual({ color: "rgb(46, 114, 213)", width: "2px", offset: "2px", background: "rgb(255, 255, 255)" });
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await paint();
		expect(forced.width).toBe("2px");
		expect(forced.color).not.toBe(forced.background);
	} finally {
		await browser.close();
		server.stop(true);
	}
});
