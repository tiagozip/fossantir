import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright-core";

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
	const type = { apiName: "people", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", titleProperty: "name", properties: { name: { dataType: { type: "string" } }, country: { dataType: { type: "string" } } } };
	server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example", country: "Norway" }, { __apiName: "people", __primaryKey: "two", name: "Other", country: "Canada" }, { __apiName: "people", __primaryKey: "three", name: "Third", country: "Norway" }], totalCount: "3" });
		if (path.startsWith("/gotham/api/")) return Response.json({ favorites: [], data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	browser = await chromium.launch();
	page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });
}, 240_000);

afterAll(async () => {
	await page?.close();
	await browser?.close();
	server?.stop(true);
});

test("removing a chart from the keyboard keeps focus on Add chart", async () => {
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	const cfg = page.getByRole("button", { name: "Configure Country chart", exact: true });
	await cfg.focus();
	await cfg.press("Enter");
	const valueDesc = page.getByRole("menuitem", { name: "Value descending", exact: true });
	await valueDesc.waitFor();
	await valueDesc.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await valueDesc.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-xp-chart-menu").count()).toBe(1);
		expect(await valueDesc.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
	await valueDesc.waitFor({ state: "hidden" });
	expect(await cfg.evaluate((node) => node === document.activeElement)).toBe(true);
	await cfg.click();
	await valueDesc.waitFor();
	expect(await valueDesc.getAttribute("class")).not.toContain("bp6-active");
	await valueDesc.focus();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Tab");
	expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal") || document.activeElement === document.body)).toBe(false);
	await valueDesc.waitFor({ state: "hidden" });
	await cfg.click();
	await valueDesc.waitFor();
	const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });
	await propSearch.click();
	await valueDesc.waitFor({ state: "hidden" });
	expect(await propSearch.evaluate((node) => node === document.activeElement)).toBe(true);
	const remove = page.getByRole("button", { name: "Remove Country chart", exact: true });
	await remove.waitFor();
	await remove.focus();
	await remove.press("Enter");
	await remove.waitFor({ state: "detached" });
	expect(await page.getByRole("region", { name: "Country chart", exact: true }).count()).toBe(0);
	expect(await page.getByRole("button", { name: "Add chart", exact: true }).evaluate((node) => node === document.activeElement)).toBe(true);
}, 240_000);

test("Tab after dismissing a facet menu leaves its closing portal", async () => {
	const filterSummary = page.locator(".gx-property-filters:not([open]) > summary");
	if (await filterSummary.count()) await filterSummary.click();
	const norway = page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).first();
	for (const key of ["Tab", "Shift+Tab"]) {
		await norway.click({ button: "right" });
		const menuItem = page.getByRole("menuitem", { name: "Keep only this value" });
		await menuItem.waitFor();
		await menuItem.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press(key);
		expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal") || document.activeElement === document.body)).toBe(false);
		await menuItem.waitFor({ state: "hidden" });
		expect(new URL(page.url()).searchParams.has("path")).toBe(false);
	}
}, 240_000);

test("Escape followed by Enter on column options and header context menu does not activate an exiting item", async () => {
	await page.getByRole("tab", { name: "Results", exact: true }).click();
	const titleTh = page.locator("th.gx-xp-col").first();
	const options = page.getByRole("button", { name: "Title column options", exact: true });
	await options.click();
	const sortDesc = page.getByRole("menuitem", { name: "Sort descending", exact: true });
	await sortDesc.waitFor();
	await sortDesc.focus();
	await page.clock.install();
	await page.clock.pauseAt(new Date(Date.now() + 1000));
	await page.keyboard.press("Escape");
	expect(await sortDesc.evaluate((node) => node.closest<HTMLElement>(".bp6-portal")?.inert)).toBe(true);
	expect(await options.evaluate((node) => node === document.activeElement)).toBe(true);
	await page.keyboard.press("Enter");
	expect(await titleTh.getAttribute("aria-sort")).toBe("none");
	await page.clock.resume();
	await sortDesc.waitFor({ state: "hidden" });
	expect(await titleTh.getAttribute("aria-sort")).toBe("none");

	const sortBtn = page.getByRole("button", { name: "Sort by Title", exact: true });
	await sortBtn.click({ button: "right" });
	await sortDesc.waitFor();
	await sortDesc.focus();
	await page.clock.pauseAt(new Date(Date.now() + 1000));
	await page.keyboard.press("Escape");
	expect(await sortDesc.evaluate((node) => node.closest<HTMLElement>(".bp6-portal")?.inert)).toBe(true);
	expect(await sortBtn.evaluate((node) => node === document.activeElement)).toBe(true);
	await page.keyboard.press("Enter");
	expect(await titleTh.getAttribute("aria-sort")).toBe("none");
	await page.clock.resume();
	await sortDesc.waitFor({ state: "hidden" });
	expect(await titleTh.getAttribute("aria-sort")).toBe("none");

	await sortBtn.click({ button: "right" });
	await sortDesc.waitFor();
	await sortDesc.click();
	await sortDesc.waitFor({ state: "hidden" });
	expect(await titleTh.getAttribute("aria-sort")).toBe("descending");
}, 240_000);

test("selected Results cells retain a visible boundary in forced colors", async () => {
	await page.getByRole("tab", { name: "Results", exact: true }).click();
	await page.emulateMedia({ forcedColors: "active", colorScheme: "light" });
	const row = page.locator('.gx-table tbody tr[data-object-key="one"]');
	await row.focus();
	await row.press("Space");
	await page.getByRole("textbox", { name: "Search properties", exact: true }).focus();
	expect(await row.getAttribute("aria-selected")).toBe("true");
	const cell = row.locator("td").nth(2);
	const boundary = await cell.evaluate((node) => {
		const style = getComputedStyle(node);
		return { width: style.outlineWidth, style: style.outlineStyle, color: style.outlineColor };
	});
	expect(boundary.width).toBe("1px");
	expect(boundary.style).toBe("solid");
	await row.press("Space");
	expect(await row.getAttribute("aria-selected")).toBe("false");
	await page.emulateMedia({ forcedColors: "none" });
}, 240_000);
