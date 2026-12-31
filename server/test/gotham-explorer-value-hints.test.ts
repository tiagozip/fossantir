import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { decodePath } from "../../web/gotham/explorer-path";

const flights = [
	{ __apiName: "flights", __primaryKey: "f1", code: "AA100", destination: "Los Angeles", origin: "Boston" },
	{ __apiName: "flights", __primaryKey: "f2", code: "AA200", destination: "Los Angeles", origin: "Denver" },
	{ __apiName: "flights", __primaryKey: "f3", code: "AA300", destination: "Lost City", origin: "Denver" },
	{ __apiName: "flights", __primaryKey: "f4", code: "AA400", destination: "Oslo", origin: "Denver" },
];

test("typing a value offers where-is suggestions from the current results", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = (await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text()) + (await Bun.file(`${root}/web/gotham/gotham.css`).text());
	const types = [{ apiName: "flights", displayName: "Flight", pluralDisplayName: "Flights", primaryKey: "id", titleProperty: "code", properties: { code: { displayName: "Code", dataType: { type: "string" } }, destination: { displayName: "Destination City Name", dataType: { type: "string" } }, origin: { displayName: "Origin", dataType: { type: "string" } } } }];
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: types });
			if (path.includes("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) return Response.json({ data: flights, totalCount: "4" });
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 900 } });
		page.setDefaultTimeout(90_000);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=flights`, { waitUntil: "domcontentloaded" });
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("l");
		expect(await page.locator(".gx-xp-value-hints").count()).toBe(0);
		await search.fill("los ");
		const hints = page.locator(".gx-xp-value-hints .bp6-menu-item");
		await hints.first().waitFor();
		expect(await hints.allInnerTexts()).toEqual(["where Destination City Name is Los Angeles", "where Destination City Name is Lost City"]);
		await page.getByRole("menuitem", { name: "where Destination City Name is Los Angeles" }).click();
		await page.getByText("Keeping objects with Destination City Name property values matching any of Los Angeles").waitFor();
		await page.waitForFunction(() => document.querySelector(".gx-xp-count")?.textContent?.includes("4 > 2"));
		expect(await search.inputValue()).toBe("");
		expect(await page.locator(".gx-xp-value-hints").count()).toBe(0);
		expect(decodePath(new URL(page.url()).searchParams.get("path"))).toEqual([{ kind: "values", key: "destination", values: ["Los Angeles"] }]);
		await search.fill("den");
		await page.getByRole("menuitem", { name: "where Origin is Denver" }).waitFor();
		expect(await page.getByRole("menuitem", { name: "where Destination City Name is Los Angeles" }).count()).toBe(0);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 600_000);
