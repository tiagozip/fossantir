import { expect, test } from "bun:test";
import { chromium } from "playwright-core";

test("a search result section title reveals every hit of that type", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const types = ["people", "inv_cases"].map((apiName) => ({ apiName, displayName: apiName === "people" ? "People" : "Cases", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } }));
	const requests: string[] = [];
	const server = Bun.serve({ port: 0, fetch: (request) => {
		const { pathname: path, searchParams } = new URL(request.url);
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: types });
		if (path.includes("/objects/")) {
			const type = path.split("/").at(-1);
			if (searchParams.get("pageSize") !== "1" && type) requests.push(type);
			if (type === "inv_cases") return searchParams.get("pageSize") === "1" ? Response.json({ data: [], totalCount: "1" }) : new Response(null, { status: 503 });
			return Response.json({ data: Array.from({ length: 57 }, (_, i) => ({ __apiName: "people", __primaryKey: String(i), name: `Needle ${i}` })), totalCount: "57" });
		}
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-oe-card").first().waitFor();
		const scope = page.getByRole("button", { name: "Search scope" });
		await scope.click();
		await page.locator(".gx-oe-scope-menu").getByRole("menuitem", { name: "Other" }).click();
		const search = page.getByRole("textbox", { name: "Search objects" });
		await search.fill("Needle");
		await search.press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-oe-hit") || document.body.textContent?.includes("Could not search objects"));
		expect(requests).toEqual(["people"]);
		await page.getByRole("button", { name: "Explore all 57 People" }).waitFor();
		const group = page.locator(".gx-oe-hitgroup");
		expect(await group.locator(".gx-oe-hit").count()).toBe(5);
		await page.getByRole("button", { name: "Show all People results" }).click();
		expect(await group.locator(".gx-oe-hit").count()).toBe(57);
		expect(await page.locator(".gx-oe-nav-row.bp6-active").innerText()).toContain("People");
		await page.locator(".gx-oe-nav-row", { hasText: "All results" }).click();
		expect(await group.locator(".gx-oe-hit").count()).toBe(5);
		await page.locator(".gx-oe-nav-row", { hasText: "People" }).click();
		expect(await group.locator(".gx-oe-hit").count()).toBe(57);
		await scope.click();
		await page.locator(".gx-oe-scope-menu").getByRole("menuitem", { name: "All", exact: true }).click();
		await page.getByText("Could not search objects", { exact: true }).waitFor();
		expect(await group.count()).toBe(0);
		expect(requests).toContain("inv_cases");
		await scope.click();
		await page.locator(".gx-oe-scope-menu").getByRole("menuitem", { name: "Other" }).click();
		await group.locator(".gx-oe-hit").first().waitFor();
		expect(await group.locator(".gx-oe-hit").count()).toBe(5);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);

test("sorts object search sections by favorite prominence then ascending match count", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const types = [
		{ apiName: "flights", displayName: "Flight", pluralDisplayName: "Flights", description: "Hub flights", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } },
		{ apiName: "carriers", displayName: "Carrier", pluralDisplayName: "Carriers", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } },
		{ apiName: "airports", displayName: "Airport", pluralDisplayName: "Airports", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } },
	];
	const hitsByType: Record<string, number> = { flights: 4, carriers: 2, airports: 1 };
	let favorites: string[] = [];
	const server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: types });
			if (path.includes("/objects/")) {
				const type = path.split("/").at(-1) ?? "";
				const n = hitsByType[type] ?? 0;
				return Response.json({ data: Array.from({ length: n }, (_, i) => ({ __apiName: type, __primaryKey: `${type}-${i}`, name: `Hub ${i}` })), totalCount: String(n) });
			}
			if (path === "/gotham/api/users/me/prefs") {
				if (request.method === "PUT") favorites = ((await request.json()) as { favorites?: string[] }).favorites ?? [];
				return Response.json({ favorites });
			}
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=Hub`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-oe-hitgroup").nth(2).waitFor({ timeout: 15_000 });
		expect(await page.locator(".gx-oe-hitgroup .gx-oe-heading").allTextContents()).toEqual(["Airports", "Carriers", "Flights"]);
		expect(await page.locator(".gx-oe-nav-row .bp6-menu-item-label").allTextContents()).toEqual(["8", "1", "2", "4"]);
		await page.locator(".gx-oe-card", { hasText: "Flights" }).locator(".gx-oe-star").click();
		await page.waitForFunction(() => document.querySelector(".gx-oe-hitgroup .gx-oe-heading")?.textContent === "Flights", undefined, { timeout: 10_000 });
		expect(await page.locator(".gx-oe-hitgroup .gx-oe-heading").allTextContents()).toEqual(["Flights", "Airports", "Carriers"]);
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
