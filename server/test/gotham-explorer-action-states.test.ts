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
		{ apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, age: { dataType: { type: "integer" } }, country: { dataType: { type: "string" } } } },
		{ apiName: "organizations", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } } } },
	];
	server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: types });
		if (path.endsWith("/people/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", displayName: "Related", objectTypeApiName: "organizations" }] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/organizations") || path.includes("/links/related")) return Response.json({ data: [{ __apiName: "organizations", __primaryKey: "org1", name: "Acme" }], totalCount: "1" });
		if (path.includes("/objects/")) return Response.json({ data: [
			{ __apiName: "people", __primaryKey: "one", name: "Alice", age: 20, country: "Norway" },
			{ __apiName: "people", __primaryKey: "two", name: "Bob", age: 22, country: "Canada" },
			{ __apiName: "people", __primaryKey: "three", name: "Cara", age: 40, country: "Norway" },
		], totalCount: "3" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
}, 240_000);

afterAll(async () => {
	await page?.close();
	await browser?.close();
	server?.stop(true);
});

const tooltipInterceptsPointer = (tooltip: ReturnType<Page["locator"]>) => tooltip.evaluate((node) => {
	const { x, y, width, height } = node.getBoundingClientRect();
	const hit = document.elementFromPoint(x + width / 2, y + height / 2);
	return !hit || node.closest(".bp6-portal")?.contains(hit) === true;
});

const openType = async () => {
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor();
	await page.getByRole("tree", { name: "Object properties", exact: true }).waitFor();
};

test("Explorer tooltips let pointer hits reach the workspace beneath them", async () => {
	await openType();
	const backButton = page.getByRole("button", { name: "Back to Explorer home", exact: true });
	await backButton.focus();
	const back = page.locator(".bp6-tooltip").filter({ hasText: "Back to Explorer home" });
	await back.waitFor();
	expect(await tooltipInterceptsPointer(back)).toBe(false);
	for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
		await backButton.evaluate(async (node, init) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, composition);
		expect(await page.locator(".gx-xp-tooltip-portal .bp6-overlay-open .bp6-tooltip").count()).toBe(1);
	}
	await page.keyboard.press("Escape");
	await back.waitFor({ state: "hidden", timeout: 3000 });
	expect(await backButton.evaluate((node) => node === document.activeElement)).toBe(true);

	const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });
	await propSearch.focus();
	await backButton.hover();
	await back.waitFor();
	for (const composition of [{ isComposing: true }, { keyCode: 229 }]) {
		await propSearch.evaluate(async (node, init) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, composition);
		expect(await page.locator(".gx-xp-tooltip-portal .bp6-overlay-open .bp6-tooltip").count()).toBe(1);
	}
	await page.keyboard.press("Escape");
	await back.waitFor({ state: "hidden", timeout: 3000 });
	expect(await propSearch.evaluate((node) => node === document.activeElement)).toBe(true);
	await page.mouse.move(0, 0);

	await page.locator(".gx-tip-target").filter({ has: page.getByRole("button", { name: "Add to graph", exact: true }) }).hover();
	const disabled = page.locator(".bp6-tooltip").filter({ hasText: "Select objects in the results first" });
	await disabled.waitFor();
	expect(await tooltipInterceptsPointer(disabled)).toBe(false);

	await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
	expect(await disabled.locator(".bp6-popover-content").evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
	await page.emulateMedia({ forcedColors: "none" });
	await page.mouse.move(0, 0);
	await disabled.waitFor({ state: "hidden" });

	const graphTarget = page.locator(".gx-tip-target").filter({ has: page.getByRole("button", { name: "Add to graph", exact: true }) });
	const firstRow = page.locator('.gx-table tbody tr[data-object-key="one"]');
	await firstRow.focus();
	await page.clock.install();
	await page.clock.pauseAt(new Date(Date.now() + 1000));
	await graphTarget.dispatchEvent("mouseover");
	await page.keyboard.press("Space");
	await page.clock.runFor(30);
	expect(await firstRow.getAttribute("aria-selected")).toBe("true");
	await page.keyboard.press("Space");
	await page.clock.runFor(200);
	expect(await firstRow.getAttribute("aria-selected")).toBe("false");
	expect(await page.locator(".gx-xp-tooltip-portal .bp6-overlay-open .bp6-tooltip").count()).toBe(0);
	await graphTarget.dispatchEvent("mouseout");
	await page.clock.runFor(10);
	await graphTarget.dispatchEvent("mouseover");
	await page.clock.runFor(250);
	expect(await page.locator(".gx-xp-tooltip-portal .bp6-overlay-open .bp6-tooltip").count()).toBe(1);
	await page.clock.resume();

	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	const favButton = page.getByRole("button", { name: "Add to favorites", exact: true }).first();
	await favButton.focus();
	const favorite = page.locator(".bp6-tooltip").filter({ hasText: "Add to favorites" });
	await favorite.waitFor();
	expect(await tooltipInterceptsPointer(favorite)).toBe(false);
	await page.keyboard.press("Escape");
	await favorite.waitFor({ state: "hidden", timeout: 3000 });
	expect(await favButton.evaluate((node) => node === document.activeElement)).toBe(true);
}, 60_000);

test("Configure chart tools stay visible while their menu owns hover and focus", async () => {
	await openType();
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	await page.getByRole("button", { name: "Configure Age chart", exact: true }).click();
	const distribution = page.getByRole("menuitem", { name: "Distribution", exact: true });
	await distribution.waitFor();
	await distribution.hover();
	await distribution.focus();
	const tools = page.locator('section[aria-label="Age chart"] .gx-xp-chart-tools');
	expect(await tools.evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
	await page.keyboard.press("Escape");
	await distribution.waitFor({ state: "hidden" });
	await page.getByRole("textbox", { name: "Search properties", exact: true }).focus();
	await page.mouse.move(0, 0);
	expect(await tools.evaluate((node) => getComputedStyle(node).opacity)).toBe("0");
}, 240_000);

test("pivot, numeric bucket and chart range activation preserve focus through result refresh", async () => {
	await openType();
	const results = page.getByRole("region", { name: "Exploration results", exact: true });
	const related = page.locator(".gx-xp-links").getByRole("button", { name: "Related", exact: true });
	await related.focus();
	await related.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor();
	await page.locator(".gx-table tbody tr").first().waitFor();
	expect(await results.evaluate((node) => node === document.activeElement)).toBe(true);
	expect(await page.locator(".gx-table tbody").innerText()).toContain("Acme");

	await page.getByRole("button", { name: "Clear all", exact: true }).click();
	await page.locator(".gx-table tbody tr").first().waitFor();
	const properties = page.getByRole("textbox", { name: "Search properties", exact: true });
	await page.locator(".gx-property-filters:not([open]) > summary").click();
	const bucket = page.locator(".gx-xp-numeric .gx-hist-row").first();
	await bucket.focus();
	await bucket.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor();
	await page.locator(".gx-table tbody tr").first().waitFor();
	expect(await properties.evaluate((node) => node === document.activeElement)).toBe(true);

	await page.getByRole("button", { name: "Clear all", exact: true }).click();
	await page.locator(".gx-table tbody tr").first().waitFor();
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	await page.locator(".gx-charts").getByRole("button", { name: "Filter Age by range", exact: true }).click();
	const min = page.getByRole("spinbutton", { name: "Age min value", exact: true });
	await min.fill("25");
	await min.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor();
	await page.locator(".gx-xp-range").waitFor({ state: "hidden" });
	expect(await properties.evaluate((node) => node === document.activeElement)).toBe(true);
	expect(await page.locator(".gx-toolbar > .bp6-tag").innerText()).toBe("1 results");
}, 240_000);

test("grouped statistics keyboard filtering restores focus and current navigation is announced", async () => {
	await openType();
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	await page.getByRole("button", { name: "Configure Age chart", exact: true }).click();
	await page.getByRole("menuitem", { name: /Statistics table/ }).hover();
	await page.getByRole("menuitem", { name: "Group by Country", exact: true }).click();
	await page.waitForFunction(() => !document.querySelector(".bp6-portal[inert]"));
	const norway = page.locator(".gx-chart-card table tbody button").filter({ hasText: "Norway" });
	await norway.focus();
	await norway.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor();
	expect(await page.getByRole("textbox", { name: "Search properties", exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);

	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	await page.locator(".gx-oe-card").first().waitFor();
	expect(await page.locator(".gx-oe-nav-row.bp6-active").getAttribute("aria-current")).toBe("true");
	await page.getByRole("menuitem", { name: /Favorites/ }).click();
	expect(await page.locator(".gx-oe-nav-row[aria-current=true]").count()).toBe(1);
	expect(await page.locator(".gx-oe-nav-row[aria-current=true]").innerText()).toContain("Favorites");
	await openType();
	await page.locator(".gx-property-types > summary").click();
	expect(await page.locator(".gx-type-row.gx-active").getAttribute("aria-current")).toBe("true");
	expect(await page.locator(".gx-type-row:not(.gx-active)").first().getAttribute("aria-current")).toBeNull();
}, 240_000);

test("categorical facet activation preserves focus and disabling Undo/Redo dismisses its tooltip", async () => {
	await openType();
	const properties = page.getByRole("textbox", { name: "Search properties", exact: true });
	await page.locator(".gx-property-filters > summary").click();
	const norway = page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).first();
	await norway.focus();
	await norway.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor();
	await page.locator(".gx-table tbody tr").first().waitFor();
	expect(await properties.evaluate((node) => node === document.activeElement)).toBe(true);

	const undo = page.getByRole("button", { name: "Undo", exact: true });
	const redo = page.getByRole("button", { name: "Redo", exact: true });
	const undoTip = page.locator(".bp6-tooltip").filter({ hasText: /^Undo$/ });
	const redoTip = page.locator(".bp6-tooltip").filter({ hasText: /^Redo$/ });
	await undo.focus();
	await undoTip.waitFor();
	await undo.press("Enter");
	await page.waitForFunction(() => document.querySelector('button[aria-label="Undo"]')?.hasAttribute("disabled"));
	await redoTip.waitFor();
	await undoTip.waitFor({ state: "hidden", timeout: 3000 });
	expect(await redo.evaluate((node) => node === document.activeElement)).toBe(true);

	await redo.press("Enter");
	await page.waitForFunction(() => document.querySelector('button[aria-label="Redo"]')?.hasAttribute("disabled"));
	await undoTip.waitFor();
	await redoTip.waitFor({ state: "hidden", timeout: 3000 });
	expect(await undo.evaluate((node) => node === document.activeElement)).toBe(true);
}, 240_000);

test("facet rows accept Enter after context menu closes and Home scope ignores composing Escape", async () => {
	await openType();
	await page.locator(".gx-property-filters > summary").click();
	const norway = page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).first();
	await norway.click({ button: "right" });
	const keepOnly = page.getByRole("menuitem", { name: "Keep only this value" });
	await keepOnly.waitFor();
	await keepOnly.focus();
	await page.keyboard.press("Escape");
	await keepOnly.waitFor({ state: "hidden" });
	await page.waitForFunction(() => !document.querySelector(".bp6-portal[inert]"));
	await norway.focus();
	await norway.press("Enter");
	await page.locator(".gx-xp-step").first().waitFor({ timeout: 5000 });
	expect(await page.locator(".gx-xp-step").count()).toBe(1);

	await page.getByRole("button", { name: "Clear all", exact: true }).click();
	await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 0);
	await page.locator(".gx-table tbody tr").first().waitFor();
	await norway.click({ button: "right" });
	await keepOnly.waitFor();
	await keepOnly.click();
	await page.locator(".gx-xp-step").first().waitFor({ timeout: 5000 });
	await norway.waitFor();
	await norway.focus();
	await norway.press("Enter");
	await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 0, undefined, { timeout: 5000 });
	expect(await page.locator(".gx-xp-step").count()).toBe(0);

	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
	await page.locator(".gx-oe-card").first().waitFor();
	const scope = page.getByRole("button", { name: "Search scope", exact: true });
	await scope.click();
	const scopeMenu = page.locator(".gx-oe-scope-menu");
	const allItem = scopeMenu.getByRole("menuitem", { name: "All", exact: true });
	await allItem.waitFor();
	await allItem.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await allItem.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-oe-scope-menu").count()).toBe(1);
		expect(await allItem.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await page.keyboard.press("Escape");
	await scopeMenu.waitFor({ state: "hidden" });
	expect(await scope.evaluate((node) => node === document.activeElement)).toBe(true);
}, 240_000);
