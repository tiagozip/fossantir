import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("selecting a display-named property suggestion keeps its object type visible", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "People", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, birthDate: { displayName: "Date of birth", dataType: { type: "date" } } } }] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example", birthDate: "2020-01-01" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`, { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Preview object type" }).waitFor();
		const search = page.getByRole("textbox", { name: "Search objects", exact: true });
		await search.fill("birth");
		await search.press("ArrowDown");
		await search.press("Enter");
		expect(new URL(page.url()).searchParams.get("q")).toBe("Date of birth");
		expect(await page.locator(".gx-oe-card", { hasText: "People" }).count()).toBeGreaterThan(0);
		expect(await page.getByText('No object types match "Date of birth"').count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
