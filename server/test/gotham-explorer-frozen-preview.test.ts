import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("an oversized frozen title leaves Results reachable with selection preview open", async () => {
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
		if (path.endsWith("/objectTypes")) return Response.json({ data: [{ apiName: "people", displayName: "People", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, age: { dataType: { type: "integer" } } } }] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example", age: 20 }, { __apiName: "people", __primaryKey: "two", name: "Another", age: 30 }], totalCount: "2" });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.addInitScript(() => {
			localStorage.setItem("gotham.explorer.widths.people", JSON.stringify({ __title: 500 }));
			localStorage.setItem("gotham.explorer.freeze.people", "2");
		});
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.locator(".gx-table tbody tr").first().locator("td").last().click();
		await page.getByText("Selection preview (1)").waitFor();
		const table = page.locator(".gx-table-wrap");
		const title = table.locator("thead th").nth(1);
		await page.waitForFunction(() => !document.querySelector(".gx-table thead th:nth-child(2)")?.getAttribute("style")?.includes("left:"));
		expect(await title.getAttribute("style")).not.toContain("left:");
		expect(await page.evaluate(() => localStorage.getItem("gotham.explorer.freeze.people"))).toBe("2");
		await table.evaluate((element) => { element.scrollLeft = 510; });
		const geometry = await table.evaluate((element) => {
			const viewport = element.getBoundingClientRect();
			const checkbox = element.querySelector(".gx-table thead th:first-child")?.getBoundingClientRect();
			const next = element.querySelector(".gx-table thead th:nth-child(3)")?.getBoundingClientRect();
			if (!checkbox || !next) throw new Error("Missing Results columns");
			return { checkboxLeft: checkbox.left, nextLeft: next.left, tableLeft: viewport.left, tableRight: viewport.right };
		});
		expect(geometry.checkboxLeft).toBeCloseTo(geometry.tableLeft, 0);
		expect(geometry.nextLeft).toBeLessThan(geometry.tableRight);
		await page.getByRole("button", { name: "Collapse selection preview" }).click();
		await page.waitForFunction(() => document.querySelector(".gx-table thead th:nth-child(2)")?.getAttribute("style")?.includes("left:"));
		expect(await title.getAttribute("style")).toContain("left:");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
