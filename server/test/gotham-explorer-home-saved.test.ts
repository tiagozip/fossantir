import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("Home search lists matching saved explorations and lists and opens them", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text());
	const explorations = [
		{ id: "e1", title: "Norway suppliers", objectType: "orgs", path: [], mode: "exploration", createdAt: "", updatedAt: "" },
		{ id: "e2", title: "Watched suppliers", objectType: "orgs", objects: ["o1"], mode: "list", createdAt: "", updatedAt: "" },
		{ id: "e3", title: "Airport review", objectType: "orgs", path: [], createdAt: "", updatedAt: "" },
	];
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "orgs", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] });
			if (path.includes("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "orgs", __primaryKey: "o1", name: "Fjord Supply" }], totalCount: "1" });
			if (path === "/gotham/api/v1/explorations") return Response.json({ data: explorations });
			if (path.startsWith("/gotham/api/v1/explorations/")) return Response.json(explorations.find((item) => path.endsWith(item.id)) ?? {}, { status: explorations.some((item) => path.endsWith(item.id)) ? 200 : 404 });
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 900 } });
		page.setDefaultTimeout(90_000);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=supplier*`, { waitUntil: "domcontentloaded" });
		const section = page.getByRole("region", { name: "Saved explorations" });
		await section.waitFor();
		const titles = await section.locator(".gx-oe-hit-title").allInnerTexts();
		expect(titles).toEqual(["Norway suppliers", "Watched suppliers"]);
		expect(await section.locator(".gx-oe-hit-props").allInnerTexts()).toEqual(["Exploration of Organizations", "List of Organizations"]);
		expect(await section.locator(".gx-oe-saved-hit .bp6-icon-th-list").count()).toBe(1);
		await page.getByRole("tab", { name: "Objects" }).click();
		expect(await section.count()).toBe(0);
		await page.getByRole("tab", { name: "All" }).click();
		const search = page.getByRole("textbox", { name: "Search objects", exact: true });
		await search.fill("airport");
		await search.press("Enter");
		await section.locator(".gx-oe-hit-title", { hasText: "Airport review" }).waitFor();
		await search.fill("nothing-matches");
		await search.press("Enter");
		await page.getByText('No objects match "nothing-matches"').waitFor();
		expect(await section.count()).toBe(0);
		await search.fill("watched");
		await search.press("Enter");
		await section.getByRole("button", { name: /Watched suppliers/ }).click();
		await page.waitForURL(/exploration=e2/);
		await page.getByText("Source: Watched suppliers").waitFor();
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
