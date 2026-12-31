import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("Home type preview resolves linked type labels outside the search scope", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const types = [
		{ apiName: "inv_cases", displayName: "Case", pluralDisplayName: "Cases", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } },
		{ apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } },
	];
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: types });
		if (path.endsWith("/inv_cases/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "relatedPerson", displayName: "Related person", objectTypeApiName: "people" }] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __primaryKey: "1", name: "Example" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const card = page.locator(".gx-oe-card", { hasText: "Cases" }).first();
		const previewButton = card.getByRole("button", { name: "Preview object type" });
		await previewButton.click();
		const preview = page.getByRole("dialog", { name: "Cases preview" });
		const target = preview.locator(".gx-oe-pv-muted");
		await target.waitFor();
		expect(await target.innerText()).toBe("People");
		expect(await target.getAttribute("title")).toBe("People");
		await page.keyboard.press("Escape");
		await preview.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Search scope" }).click();
		await page.locator(".gx-oe-scope-menu").getByRole("menuitem", { name: /Investigations/ }).click();
		await previewButton.click();
		await target.waitFor();
		expect(await target.innerText()).toBe("People");
		expect(await target.getAttribute("title")).toBe("People");
		await preview.getByRole("button", { name: "Start exploration" }).click();
		await page.waitForFunction(() => new URLSearchParams(location.search).get("type") === "inv_cases");
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await preview.count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 60_000);
