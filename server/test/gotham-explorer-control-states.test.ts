import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";

let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
let page: Page;

beforeAll(async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((file) => file.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const types = [
		{
			apiName: "people",
			displayName: "Person",
			pluralDisplayName: "People",
			primaryKey: "id",
			titleProperty: "name",
			properties: {
				name: { dataType: { type: "string" } },
				age: { dataType: { type: "integer" } },
				country: { dataType: { type: "string" } },
			},
		},
		{
			apiName: "organizations",
			displayName: "Organization",
			pluralDisplayName: "Organizations",
			primaryKey: "id",
			titleProperty: "name",
			properties: { name: { dataType: { type: "string" } } },
		},
	];
	let favorites = ["people"];
	server = Bun.serve({
		port: 0,
		fetch: async (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: types });
			if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) {
				return Response.json({
					data: [
						{ __apiName: "people", __primaryKey: "one", name: "Alice", age: 20, country: "Norway" },
						{ __apiName: "people", __primaryKey: "two", name: "Bob", age: 22, country: "Canada" },
						{ __apiName: "people", __primaryKey: "three", name: "Cara", age: 40, country: "Norway" },
					],
					totalCount: "3",
				});
			}
			if (path === "/gotham/api/users/me/prefs") {
				if (request.method === "PUT") {
					const body = (await request.json()) as { favorites?: string[] };
					favorites = body.favorites ?? [];
				}
				return Response.json({ favorites });
			}
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
}, 240_000);

afterAll(async () => {
	await page?.close();
	await browser?.close();
	server?.stop(true);
});

test("Chart Apply filter, Undo/Redo, and Move chart controls retain keyboard focus when disabled or unmounted", async () => {
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });
	const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });

	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	const norway = page.locator(".gx-chart-card .gx-hist-row").filter({ hasText: "Norway" }).first();
	await norway.click();
	const applyFilter = page.getByRole("button", { name: "Apply filter", exact: true });
	await applyFilter.focus();
	await applyFilter.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor();
	expect(await propSearch.evaluate((el) => el === document.activeElement)).toBe(true);

	const undo = page.getByRole("button", { name: "Undo", exact: true });
	const redo = page.getByRole("button", { name: "Redo", exact: true });
	await undo.focus();
	await undo.press("Enter");
	await page.waitForFunction(() => document.querySelector('button[aria-label="Undo"]')?.hasAttribute("disabled"));
	expect(await redo.evaluate((el) => el === document.activeElement)).toBe(true);

	await redo.press("Enter");
	await page.waitForFunction(() => document.querySelector('button[aria-label="Redo"]')?.hasAttribute("disabled"));
	expect(await undo.evaluate((el) => el === document.activeElement)).toBe(true);

	const moveAgeEarlier = page.getByRole("button", { name: "Move Age chart earlier", exact: true });
	const moveAgeLater = page.getByRole("button", { name: "Move Age chart later", exact: true });
	await moveAgeEarlier.focus();
	await moveAgeEarlier.press("Enter");
	await page.waitForFunction(() => document.querySelector('button[aria-label="Move Age chart earlier"]')?.hasAttribute("disabled"));
	expect(await moveAgeLater.evaluate((el) => el === document.activeElement)).toBe(true);

	await moveAgeLater.press("Enter");
	await page.waitForFunction(() => document.querySelector('button[aria-label="Move Age chart later"]')?.hasAttribute("disabled"));
	expect(await moveAgeEarlier.evaluate((el) => el === document.activeElement)).toBe(true);
}, 240_000);

test("numeric histogram buckets expose aria-pressed and Home Favorites unfavorite keeps keyboard focus", async () => {
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });
	const filterSummary = page.locator(".gx-property-filters:not([open]) > summary");
	if (await filterSummary.count()) await filterSummary.click();
	const firstBucket = page.locator(".gx-xp-numeric .gx-hist-row").first();
	expect(await firstBucket.getAttribute("aria-pressed")).toBe("false");
	await firstBucket.click();
	await page.locator(".gx-xp-step").first().waitFor();
	const rangeSteps = page.locator(".gx-xp-step");
	expect(await rangeSteps.count()).toBe(1);
	const buckets = page.locator(".gx-xp-numeric .gx-hist-row");
	expect(await buckets.first().getAttribute("aria-pressed")).not.toBeNull();

	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	await page.locator(".gx-oe-card").first().waitFor();
	await page.getByRole("menuitem", { name: /Favorites/ }).click();
	const favStar = page.locator(".gx-oe-card .gx-oe-star").first();
	await favStar.waitFor();
	await favStar.focus();
	await favStar.press("Enter");
	await page.getByText("No favorite object types").waitFor();
	const homeSearch = page.getByRole("textbox", { name: "Search objects", exact: true });
	expect(await homeSearch.evaluate((el) => el === document.activeElement)).toBe(true);
}, 240_000);
