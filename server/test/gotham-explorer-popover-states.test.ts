import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";
import { pauseSoon } from "./clock-pause";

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
	const type = {
		apiName: "people",
		displayName: "Person",
		pluralDisplayName: "People",
		primaryKey: "id",
		titleProperty: "name",
		properties: {
			name: { dataType: { type: "string" } },
			age: { dataType: { type: "integer" } },
			country: { dataType: { type: "string" } },
			extra: { dataType: { type: "string" } },
		},
	};
	server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [type] });
			if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
			if (path.includes("/objects/")) {
				return Response.json({
					data: [
						{ __apiName: "people", __primaryKey: "one", name: "Alice", age: 20, country: "Norway", extra: "Alpha" },
						{ __apiName: "people", __primaryKey: "two", name: "Bob", age: 40, country: "Canada", extra: "Beta" },
						{ __apiName: "people", __primaryKey: "three", name: "Cara", age: 30, country: "Norway", extra: "Gamma" },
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
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 60_000 });
	await page.clock.install();
}, 240_000);

const escapeThenEnter = async () => {
	await pauseSoon(page);
	await page.keyboard.press("Escape");
	await page.keyboard.press("Enter");
	await page.clock.resume();
};

afterAll(async () => {
	await page?.close();
	await browser?.close();
	server?.stop(true);
});

test("range Escape returns focus before Tab and does not steal it after exit", async () => {
	await page.locator(".gx-property-filters > summary").click();
	const trigger = page.getByRole("button", { name: "Filter Age by range", exact: true });
	for (const key of ["Tab", "Shift+Tab"]) {
		await trigger.click();
		const input = page.getByRole("spinbutton", { name: "Age min value", exact: true });
		await input.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		expect(await trigger.evaluate((node) => node === document.activeElement)).toBe(true);
		await page.keyboard.press(key);
		const destination = await page.evaluate(() => document.activeElement?.outerHTML);
		expect(destination).not.toBe(await trigger.evaluate((node) => node.outerHTML));
		await page.clock.runFor(500);
		expect(await page.evaluate(() => document.activeElement?.outerHTML)).toBe(destination);
		await page.clock.resume();
	}
}, 60_000);

test("range Escape rejects activation until the popup exits", async () => {
	const disclosure = page.locator(".gx-property-filters");
	if (await disclosure.getAttribute("open") === null) await disclosure.locator("summary").click();
	const trigger = page.getByRole("button", { name: "Filter Age by range", exact: true });
	for (const key of ["Enter", "Space"]) {
		await trigger.click();
		const input = page.getByRole("spinbutton", { name: "Age min value", exact: true });
		await input.focus();
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		await page.keyboard.press(key);
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await page.clock.runFor(500);
		expect(await trigger.getAttribute("aria-expanded")).toBe("false");
		await page.clock.resume();
	}
}, 60_000);

test("range Enter submission preserves a usable focus destination", async () => {
	const disclosure = page.locator(".gx-property-filters");
	if (await disclosure.getAttribute("open") === null) await disclosure.locator("summary").click();
	const trigger = page.getByRole("button", { name: "Filter Age by range", exact: true });
	await trigger.click();
	const max = page.getByRole("spinbutton", { name: "Age max value", exact: true });
	await max.fill("35");
	await max.press("Enter");
	await page.locator(".gx-xp-range").waitFor({ state: "hidden" });
	expect(await trigger.evaluate((node) => node === document.activeElement)).toBe(true);
	await page.locator(".gx-xp-numeric").getByRole("button", { name: "Clear", exact: true }).click();
	await page.locator(".gx-table tbody tr").first().waitFor();
}, 60_000);

test("column options preserve outside click focus, handle Hide column focus, and show no-match empty state", async () => {
	const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });
	const ageOptions = page.getByRole("button", { name: "Age column options", exact: true });
	await ageOptions.click();
	const sortAsc = page.getByRole("menuitem", { name: "Sort ascending", exact: true });
	await sortAsc.waitFor();
	await propSearch.click();
	await sortAsc.waitFor({ state: "hidden" });
	expect(await propSearch.evaluate((el) => el === document.activeElement)).toBe(true);

	await ageOptions.click();
	const hideCol = page.getByRole("menuitem", { name: "Hide this column", exact: true });
	await hideCol.waitFor();
	await hideCol.focus();
	await hideCol.press("Enter");
	await hideCol.waitFor({ state: "hidden" });
	expect(await page.getByRole("button", { name: "Age column options", exact: true }).count()).toBe(0);
	expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest(".bp6-portal"))).toBe(false);

	const titleOptions = page.getByRole("button", { name: "Title column options", exact: true });
	await titleOptions.click();
	await page.getByRole("menuitem", { name: "Configure columns" }).hover();
	const colSearch = page.getByRole("textbox", { name: "Search columns", exact: true });
	await colSearch.waitFor();
	await colSearch.fill("zzzz-no-match");
	const noMatch = page.getByRole("menuitem", { name: "No matching columns", exact: true });
	await noMatch.waitFor();
	expect(await noMatch.getAttribute("aria-disabled")).toBe("true");
	await colSearch.fill("");
	await page.getByRole("menuitem", { name: "Age", exact: true }).waitFor();
	expect(await noMatch.count()).toBe(0);
	await propSearch.click();
	await sortAsc.waitFor({ state: "hidden" });
}, 240_000);

test("hiding the owning column from Configure columns focuses Results", async () => {
	const results = page.getByRole("region", { name: "Exploration results", exact: true });
	const ageOptions = page.getByRole("button", { name: "Age column options", exact: true });
	for (const action of ["Hide all columns", "Age"]) {
		await page.evaluate(() => localStorage.removeItem("gotham.explorer.columns.people"));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await ageOptions.click();
		await page.getByRole("menuitem", { name: /Configure columns/ }).hover();
		const item = page.getByRole("menuitem", { name: action, exact: true });
		await item.focus();
		await item.press("Enter");
		await ageOptions.waitFor({ state: "detached" });
		await page.waitForFunction(() => document.activeElement === document.querySelector(".gx-results"), undefined, { timeout: 3000 });
		expect(await results.evaluate((node) => node === document.activeElement)).toBe(true);

	}
	const sortTitle = page.getByRole("button", { name: "Sort by Title", exact: true });
	for (const key of ["Tab", "Shift+Tab"]) {
		await sortTitle.click({ button: "right" });
		const sortDesc = page.getByRole("menuitem", { name: "Sort descending", exact: true });
		await sortDesc.waitFor();
		await sortDesc.focus();
		await page.keyboard.press("Escape");
		await page.keyboard.press(key);
		expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
		await sortDesc.waitFor({ state: "hidden" });
	}
}, 60_000);

test("Save popover preserves outside focus and keeps Escape+Tab/Enter off body and portals", async () => {
	const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });
	const saveBtn = page.getByRole("button", { name: "Save as", exact: true });
	const saveInput = page.getByRole("textbox", { name: "Exploration name", exact: true });
	for (let round = 0; round < 4; round++) {
		for (const key of ["Tab", "Shift+Tab"]) {
			await saveBtn.click();
			await saveInput.waitFor();
			await saveInput.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
			await saveInput.waitFor({ state: "hidden" });
		}
	}
	await saveBtn.click();
	await saveInput.waitFor();
	await saveInput.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await saveInput.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-xp-save").count()).toBe(1);
		expect(await saveInput.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await escapeThenEnter();
	await saveInput.waitFor({ state: "hidden" });
	expect(await saveBtn.evaluate((el) => el === document.activeElement)).toBe(true);
	await saveBtn.click();
	await saveInput.waitFor();
	await propSearch.click();
	await saveInput.waitFor({ state: "hidden" });
	expect(await propSearch.evaluate((el) => el === document.activeElement)).toBe(true);
}, 240_000);

test("Add chart popover preserves outside focus and keeps Escape+Tab/Enter off body and portals", async () => {
	const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	const addChart = page.getByRole("button", { name: "Add chart", exact: true });
	const chartSearch = page.getByRole("textbox", { name: "Search chart properties", exact: true });
	await addChart.click();
	await chartSearch.waitFor();
	await propSearch.click();
	await chartSearch.waitFor({ state: "hidden" });
	expect(await propSearch.evaluate((el) => el === document.activeElement)).toBe(true);

	for (let round = 0; round < 4; round++) {
		for (const key of ["Tab", "Shift+Tab"]) {
			await addChart.click();
			await chartSearch.waitFor();
			await chartSearch.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press(key);
			expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
			await chartSearch.waitFor({ state: "hidden" });
		}
	}
	await addChart.click();
	await chartSearch.waitFor();
	await chartSearch.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await chartSearch.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-xp-chart-picker").count()).toBe(1);
		expect(await chartSearch.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await escapeThenEnter();
	await chartSearch.waitFor({ state: "hidden" });
	expect(await addChart.evaluate((el) => el === document.activeElement)).toBe(true);
}, 240_000);

test("RangePopover and facet/column context menus stay open during composing Escape", async () => {
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor();
	await page.locator(".gx-property-filters > summary").click();

	const rangeBtn = page.getByRole("button", { name: "Filter Age by range", exact: true });
	await rangeBtn.click();
	const minSpin = page.getByRole("spinbutton", { name: "Age min value", exact: true });
	await minSpin.waitFor();
	await minSpin.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await minSpin.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-xp-range").count()).toBe(1);
		expect(await minSpin.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await page.keyboard.press("Escape");
	await minSpin.waitFor({ state: "hidden" });

	const norway = page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).first();
	await norway.click({ button: "right" });
	const keepOnly = page.getByRole("menuitem", { name: "Keep only this value" });
	await keepOnly.waitFor();
	await keepOnly.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await keepOnly.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-explorer-facet-menu").count()).toBe(1);
		expect(await keepOnly.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await page.keyboard.press("Escape");
	await keepOnly.waitFor({ state: "hidden" });

	const sortTitle = page.getByRole("button", { name: "Sort by Title", exact: true });
	await sortTitle.click({ button: "right" });
	const sortDesc = page.getByRole("menuitem", { name: "Sort descending", exact: true });
	await sortDesc.waitFor();
	await sortDesc.focus();
	for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
		await sortDesc.evaluate(async (node, composition) => {
			node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...composition }));
			await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
		}, init);
		expect(await page.locator(".bp6-overlay-open .gx-xp-column-context").count()).toBe(1);
		expect(await sortDesc.evaluate((node) => node === document.activeElement)).toBe(true);
	}
	await page.keyboard.press("Escape");
	await sortDesc.waitFor({ state: "hidden" });
}, 240_000);

test("clicking a trigger while its popover is closing opens the popover again", async () => {
	await page.evaluate(() => localStorage.clear());
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor();
	await page.locator(".gx-property-filters > summary").click();
	const reopen = async (name: string, content: string, control: string) => {
		const trigger = page.getByRole("button", { name, exact: true });
		await trigger.click();
		await page.locator(content).waitFor();
		await page.locator(control).first().focus();
		await trigger.scrollIntoViewIfNeeded();
		const box = await trigger.boundingBox();
		if (!box) throw new Error(`Missing ${name}`);
		await pauseSoon(page);
		await page.keyboard.press("Escape");
		expect(await page.locator(content).count(), name).toBe(1);
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		await page.clock.runFor(1000);
		await page.clock.resume();
		expect(await page.locator(`.bp6-overlay-open ${content}`).count(), name).toBe(1);
		await page.locator(control).first().click({ trial: true });
		await trigger.click();
		await page.locator(content).waitFor({ state: "detached" });
	};
	await reopen("Save as", ".gx-xp-save", ".gx-xp-save input");
	await reopen("Explorations", ".gx-xp-open-list", ".gx-xp-open-list");
	await reopen("Age column options", ".bp6-popover .bp6-menu", ".bp6-popover [role=menuitem]:not([aria-disabled=true])");
	await reopen("Filter Age by range", ".gx-xp-range", ".gx-xp-range input");
	await page.getByRole("tab", { name: "Charts", exact: true }).click();
	await reopen("Add chart", ".gx-xp-chart-picker", ".gx-xp-chart-picker input");
}, 240_000);
