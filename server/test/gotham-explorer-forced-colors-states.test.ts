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
	server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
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
			if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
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

test("active nav, typeahead, type, facet and preview states remain distinct in forced colors", async () => {
	await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	await page.locator(".gx-oe-card").first().waitFor({ timeout: 60_000 });

	const selectedHomeTab = page.locator('.gx-oe-tabs .bp6-tab[aria-selected="true"]');
	expect((await readIndicator(selectedHomeTab)).outlineStyle).toBe("solid");
	expect((await readIndicator(selectedHomeTab)).outlineWidth).toBe("2px");
	expect((await readIndicator(page.locator('.gx-oe-tabs .bp6-tab[aria-selected="false"]').first())).outlineStyle).toBe("none");
	expect((await readIndicator(page.locator(".gx-oe-seg.bp6-active").first())).outlineStyle).toBe("solid");

	const activeNav = await readIndicator(page.locator(".gx-oe-nav-row.bp6-active"));
	const inactiveNav = await readIndicator(page.locator(".gx-oe-nav-row:not(.bp6-active)").first());
	expect(activeNav.outlineStyle).toBe("solid");
	expect(activeNav.outlineWidth).toBe("1px");
	expect(activeNav.background).not.toBe(inactiveNav.background);

	const search = page.getByRole("textbox", { name: "Search objects", exact: true });
	await search.click();
	await search.fill("peo");
	await page.locator(".gx-oe-suggest-row.gx-on").waitFor();
	const activeSuggest = await readIndicator(page.locator(".gx-oe-suggest-row.gx-on"));
	const inactiveSuggest = await readIndicator(page.locator(".gx-oe-suggest-row:not(.gx-on)").first());
	expect(activeSuggest.outlineStyle).toBe("solid");
	expect(activeSuggest.outlineWidth).toBe("1px");
	expect(activeSuggest.background).not.toBe(inactiveSuggest.background);

	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });

	expect((await readIndicator(page.locator('.gx-inline-tabs .bp6-tab[aria-selected="true"]'))).outlineStyle).toBe("solid");
	expect((await readIndicator(page.locator('.gx-inline-tabs .bp6-tab[aria-selected="true"]'))).outlineWidth).toBe("2px");
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	expect((await readIndicator(page.getByRole("tab", { name: "Charts", exact: true }))).outlineStyle).toBe("solid");
	await page.getByRole("tab", { name: "Results", exact: true }).click();
	await page.locator(".gx-property-types > summary").click();
	const activeType = await readIndicator(page.locator(".gx-type-row.gx-active"));
	const inactiveType = await readIndicator(page.locator(".gx-type-row:not(.gx-active)").first());
	expect(activeType.outlineStyle).toBe("solid");
	expect(activeType.outlineWidth).toBe("1px");
	expect(activeType.background).not.toBe(inactiveType.background);

	await page.locator(".gx-property-filters > summary").click();
	const norway = page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).first();
	const beforePick = await readIndicator(norway);
	await norway.click();
	await page.locator(".gx-xp-step").first().waitFor();
	const activeFacet = await readIndicator(norway);
	expect(activeFacet.outlineStyle).toBe("solid");
	expect(activeFacet.outlineWidth).toBe("1px");
	expect(activeFacet.background).not.toBe(beforePick.background);

	await page.getByRole("button", { name: "Clear all", exact: true }).click();
	await page.locator('.gx-table tbody tr[data-object-key="one"]').click();
	await page.locator('.gx-table tbody tr[data-object-key="two"]').click();
	const activeCard = await readIndicator(page.locator('.gx-xp-preview-cards .bp6-button[aria-pressed="true"]'));
	const inactiveCard = await readIndicator(page.locator('.gx-xp-preview-cards .bp6-button[aria-pressed="false"]').first());
	expect(activeCard.outlineStyle).toBe("solid");
	expect(activeCard.outlineWidth).toBe("1px");
	expect(activeCard.background).not.toBe(inactiveCard.background);

	await page.emulateMedia({ forcedColors: "none" });
	const normalFacet = await readIndicator(page.locator(".gx-type-row.gx-active"));
	expect(normalFacet.outlineStyle).toBe("none");
}, 240_000);

test("Explorer popover containers and inputs remain outlined and focus-visible in forced colors", async () => {
	await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });

	await page.getByRole("button", { name: "Save as", exact: true }).click();
	const saveInput = page.getByRole("textbox", { name: "Exploration name", exact: true });
	await saveInput.waitFor();
	await saveInput.focus();
	expect((await readIndicator(page.locator(".gx-xp-save"))).outlineStyle).toBe("solid");
	expect((await readIndicator(saveInput)).outlineWidth).toBe("2px");
	expect((await readIndicator(saveInput)).outlineStyle).toBe("solid");
	await page.keyboard.press("Escape");
	await saveInput.waitFor({ state: "hidden" });

	await page.locator(".gx-property-filters > summary").click();
	await page.getByRole("button", { name: "Filter Age by range", exact: true }).click();
	const minSpin = page.getByRole("spinbutton", { name: "Age min value", exact: true });
	const maxSpin = page.getByRole("spinbutton", { name: "Age max value", exact: true });
	await minSpin.waitFor();
	await minSpin.focus();
	expect((await readIndicator(page.locator(".gx-xp-range"))).outlineStyle).toBe("solid");
	expect((await readIndicator(minSpin)).outlineWidth).toBe("2px");
	expect((await readIndicator(maxSpin)).outlineWidth).toBe("1px");
	await page.keyboard.press("Escape");
	await minSpin.waitFor({ state: "hidden" });

	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	await page.getByRole("button", { name: "Add chart", exact: true }).click();
	const chartSearch = page.getByRole("textbox", { name: "Search chart properties", exact: true });
	await chartSearch.waitFor();
	await chartSearch.focus();
	expect((await readIndicator(page.locator(".gx-xp-chart-picker"))).outlineStyle).toBe("solid");
	expect((await readIndicator(chartSearch)).outlineWidth).toBe("2px");
	await page.keyboard.press("Escape");
	await chartSearch.waitFor({ state: "hidden" });

	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	await page.locator(".gx-oe-card").first().waitFor();
	await page.getByRole("button", { name: "Preview object type", exact: true }).first().click();
	await page.locator(".gx-oe-pv").waitFor();
	expect((await readIndicator(page.locator(".gx-oe-pv"))).outlineStyle).toBe("solid");
	await page.emulateMedia({ forcedColors: "none" });
	expect((await readIndicator(page.locator(".gx-oe-pv"))).outlineStyle).toBe("none");
}, 240_000);
