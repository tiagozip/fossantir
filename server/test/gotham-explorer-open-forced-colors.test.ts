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
				name: { displayName: "Name", dataType: { type: "string" } },
				age: { displayName: "Age", dataType: { type: "integer" } },
				country: { displayName: "Country", dataType: { type: "string" } },
			},
		},
	];
	server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			const asset = path.match(/^\/assets\/content-addressable-storage\/frontend\/([a-f0-9]{64}\.svg)$/);
			if (asset) return new Response(Bun.file(`${root}/bundles/frontend/${asset[1]}`));
			if (path.endsWith("/objectTypes")) return Response.json({ data: types });
			if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) {
				return Response.json({
					data: [
						{ __apiName: "people", __primaryKey: "one", name: "Alice", age: 20, country: "Norway" },
						{ __apiName: "people", __primaryKey: "two", name: "Bob", age: 40, country: "Canada" },
						{ __apiName: "people", __primaryKey: "three", name: "Cara", age: 30, country: "Norway" },
					],
					totalCount: "3",
				});
			}
			if (path === "/gotham/api/v1/explorations") {
				return Response.json({ data: [{ id: "exp-1", title: "Saved Norway", objectType: "people", path: [] }] });
			}
			if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
}, 300_000);

afterAll(async () => {
	await page?.close();
	await browser?.close();
	server?.stop(true);
});

const readIndicator = (locator: ReturnType<Page["locator"]>) =>
	locator.evaluate((el) => {
		const style = getComputedStyle(el);
		return {
			outlineWidth: style.outlineWidth,
			outlineStyle: style.outlineStyle,
			background: style.backgroundColor,
			color: style.color,
		};
	});

test("Explorations search input, facet context menu and active popup items remain distinct in forced colors", async () => {
	await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`, { waitUntil: "domcontentloaded", timeout: 180_000 });
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 180_000 });

	await page.getByRole("button", { name: "Explorations", exact: true }).click();
	const openSearch = page.getByRole("textbox", { name: "Search explorations", exact: true });
	await openSearch.waitFor();
	expect((await readIndicator(openSearch)).outlineStyle).toBe("solid");
	expect((await readIndicator(openSearch)).outlineWidth).toBe("1px");
	await openSearch.focus();
	expect((await readIndicator(openSearch)).outlineWidth).toBe("2px");
	await page.keyboard.press("Escape");
	await openSearch.waitFor({ state: "detached" });

	await page.locator(".gx-property-filters > summary").click();
	await page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).first().click({ button: "right" });
	const facetMenu = page.locator(".gx-explorer-facet-menu .bp6-menu");
	await facetMenu.waitFor();
	expect((await readIndicator(facetMenu)).outlineStyle).toBe("solid");
	await page.keyboard.press("Escape");
	await facetMenu.waitFor({ state: "detached" });

	await page.getByRole("button", { name: "Sort by Name", exact: true }).click();
	await page.getByRole("button", { name: "Sort by Name", exact: true }).click();
	await page.getByRole("button", { name: "Name column options", exact: true }).click();
	const sortAscItem = page.locator(".gx-xp-column-menu .bp6-menu-item").filter({ hasText: "Sort ascending" });
	const sortDescItem = page.locator(".gx-xp-column-menu .bp6-menu-item.bp6-active");
	await sortAscItem.focus();
	const activePopupItem = await readIndicator(sortDescItem);
	const inactivePopupItem = await readIndicator(page.locator(".gx-xp-column-menu .bp6-menu-item:not(.bp6-active)").nth(1));
	expect(activePopupItem.outlineStyle).toBe("solid");
	expect(activePopupItem.outlineWidth).toBe("1px");
	expect(activePopupItem.background).not.toBe(inactivePopupItem.background);

	await page.emulateMedia({ forcedColors: "none" });
	expect((await readIndicator(sortDescItem)).outlineStyle).toBe("none");
}, 300_000);
