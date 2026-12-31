import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const properties = {
	name: { displayName: "Name", dataType: { type: "string" } },
	country: { displayName: "Country", dataType: { type: "string" } },
	age: { displayName: "Age", dataType: { type: "integer" } },
	born: { displayName: "Date of birth", dataType: { type: "date" } },
	active: { displayName: "Active", dataType: { type: "boolean" } },
	unused: { displayName: "Unpopulated property", dataType: { type: "string" } },
};
const longLabel = "VeryLongOntologyPropertyName".repeat(5);
const types = [{ apiName: "people", displayName: "People", primaryKey: "id", titleProperty: "name", properties }, { apiName: "places", displayName: "Places", primaryKey: "id", properties: { city: { dataType: { type: "string" } }, locality: { displayName: longLabel, dataType: { type: "string" } } } }, { apiName: "empty_type", displayName: "Empty type", primaryKey: "id", properties: {} }];
const people = [
	{ __apiName: "people", __primaryKey: "one", name: "Ada", country: "Norway", age: 20, born: "2000-01-01", active: false },
	{ __apiName: "people", __primaryKey: "two", name: "Bo", country: "Canada", age: 40, born: "1980-01-01", active: true },
	{ __apiName: "people", __primaryKey: "three", name: "Cy", country: "Norway", age: 60, active: true },
];

beforeAll(async () => {
	const root = `${import.meta.dir}/../..`;
	const build = async (baseline = false) => {
		const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser", plugins: baseline ? [{ name: "baseline", setup(builder) {
			builder.onLoad({ filter: /\/web\/gotham\/explorer\.tsx$/ }, () => ({ contents: execFileSync("git", ["show", "ef95bbd24:web/gotham/explorer.tsx"], { cwd: root }).toString(), loader: "tsx" }));
		} }] : [] });
		if (!built.success) throw new Error(built.logs.map(String).join("\n"));
		return await built.outputs.find((file) => file.path.endsWith(".js"))?.text();
	};
	const js = await build();
	const before = process.env.EXPLORER_TREE_CAPTURE ? await build(true) : "";
	const fonts = [[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"], [600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"]] as const;
	const blueprint = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text();
	const fontCss = fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2)}`).join("");
	const css = blueprint + await Bun.file(`${root}/web/gotham/gotham.css`).text() + fontCss;
	const beforeCss = before ? blueprint + execFileSync("git", ["show", "ef95bbd24:web/gotham/gotham.css"], { cwd: root }).toString() + fontCss : "";
	server = Bun.serve({ port: 0, fetch(request) {
		const url = new URL(request.url);
		const path = url.pathname;
		if (path === "/app.js") return new Response(url.searchParams.has("before") ? before : js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(url.searchParams.has("before") ? beforeCss : css, { headers: { "content-type": "text/css" } });
		const asset = path.match(/^\/assets\/content-addressable-storage\/frontend\/([a-f0-9]{64}\.svg)$/);
		if (asset) return new Response(Bun.file(`${root}/bundles/frontend/${asset[1]}`));
		const font = fonts.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`));
		if (path.endsWith("/objectTypes")) return Response.json({ data: types });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.endsWith("/objects/people")) return Response.json({ data: people, totalCount: "3" });
		if (path.endsWith("/objects/places")) return Response.json({ data: [{ __apiName: "places", __primaryKey: "p", city: "Oslo", locality: "Oslo" }], totalCount: "1" });
		if (path.endsWith("/objects/empty_type")) return Response.json({ data: [{ __apiName: "empty_type", __primaryKey: "e" }], totalCount: "1" });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		const suffix = url.searchParams.has("before") ? "?before" : "";
		return new Response(`<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css${suffix}"></head><body class="bp6-dark"><div style="height:32px"></div><div id="root" style="height:calc(100vh - 32px)"></div><script type="module" src="/app.js${suffix}"></script></body></html>`, { headers: { "content-type": "text/html" } });
	} });
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => { await browser?.close(); server?.stop(true); });
const open = async (page: Page) => {
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people`);
	await page.locator(".gx-table tbody tr").first().waitFor();
	await page.getByRole("tree", { name: "Object properties" }).waitFor();
};

test("ontology tree selects a property without filtering then preserves value and range filters", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const tree = page.getByRole("tree", { name: "Object properties" });
		expect(await tree.getByRole("treeitem").count()).toBe(7);
		const country = tree.getByRole("treeitem", { name: "Country, string", exact: true });
		await country.click();
		expect(await country.getAttribute("aria-selected")).toBe("true");
		expect(await page.locator(".gx-table tbody tr").count()).toBe(3);
		expect(new URL(page.url()).searchParams.has("path")).toBe(false);
		await page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Norway" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 2);
		expect(new URL(page.url()).searchParams.get("path")).toContain("Norway");
		expect(await country.locator(".gx-property-count").textContent()).toBe("2");
		const born = tree.getByRole("treeitem", { name: "Date of birth, date", exact: true });
		expect(await born.locator(".gx-property-count").textContent()).toBe("1");
		expect(await born.getAttribute("aria-description")).toBe("1 of 2 loaded objects have a value");
		expect(await born.locator(".gx-property-coverage > span").evaluate((el) => (el as HTMLElement).style.width)).toBe("50%");
		await page.getByRole("button", { name: "Clear all", exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 3);
		await page.locator(".gx-facet .gx-hist-row").filter({ hasText: "Canada" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Keep only this value", exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		await page.getByRole("button", { name: "Clear all", exact: true }).click();
	} finally { await page.close(); }
}, 240_000);

test("results headers show the property datatype separately from the reorder handle", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		for (const [label, kind] of [["Date of birth", "date"], ["Age", "integer"], ["Name", "string"]]) {
			const sort = page.getByRole("button", { name: `Sort by ${label}`, exact: true });
			const item = page.getByRole("treeitem", { name: `${label}, ${kind}`, exact: true });
			const glyph = await item.locator("svg path").first().getAttribute("d");
			expect(glyph).toBeTruthy();
			expect(await sort.locator(".gx-icon path").first().getAttribute("d")).toBe(glyph);
		}
		const before = await page.getByRole("columnheader").allTextContents();
		await page.getByRole("button", { name: "Move Age column" }).press("ArrowLeft");
		const after = await page.getByRole("columnheader").allTextContents();
		expect(after.indexOf("Age")).toBe(before.indexOf("Age") - 1);
	} finally { await page.close(); }
}, 240_000);

test("column options distinguish clearing sorts, configuring columns and freezing columns", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		await page.getByRole("button", { name: "Sort by Name", exact: true }).click();
		await page.getByRole("button", { name: "Name column options", exact: true }).click();
		for (const [action, glyph] of [["Clear all sorts", "remove"], ["Configure columns", "cog"], ["Freeze 3 columns", "lock"]]) {
			const item = page.getByRole("menuitem").filter({ has: page.getByText(action, { exact: true }) });
			await item.waitFor();
			expect(await item.locator(`[data-icon="${glyph}"]`).count()).toBe(1);
		}
	} finally { await page.close(); }
}, 240_000);

test("add chart identifies date and boolean properties by datatype", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.addInitScript(() => localStorage.setItem("gotham.explorer.charts.people", "[]"));
		await open(page);
		await page.getByRole("tab", { name: "Charts", exact: true }).click();
		await page.getByRole("button", { name: "Add chart", exact: true }).click();
		for (const [name, icon] of [["Date of birth", "calendar"], ["Active", "tick-circle"], ["Age", "numerical"], ["Name", "font"]]) {
			const option = page.getByRole("menuitem", { name, exact: true });
			await option.waitFor();
			expect(await option.locator(`[data-icon="${icon}"]`).count()).toBe(1);
		}
	} finally { await page.close(); }
}, 240_000);

test("truncated results cells expose their complete displayed values", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	const name = "LongUniquePersonName".repeat(15);
	const country = "LongUniqueCountryName".repeat(15);
	try {
		await page.route((url) => url.pathname.endsWith("/objects/people"), (route) => route.fulfill({ json: { data: [{ __apiName: "people", __primaryKey: "one", name, country }], totalCount: "1" } }));
		await open(page);
		const row = page.locator(".gx-table tbody tr").first();
		for (const [value, count] of [[name, 2], [country, 1]] as const) {
			const cells = row.locator("td").filter({ hasText: value });
			expect(await cells.count()).toBe(count);
			for (const cell of await cells.all()) {
				expect(await cell.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
				expect(await cell.getAttribute("title")).toBe(value);
			}
		}
	} finally { await page.close(); }
}, 240_000);

test("back to explorer home uses a chevron and retains keyboard activation", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const back = page.getByRole("button", { name: "Back to Explorer home", exact: true });
		expect(await back.locator('[data-icon="chevron-left"]').count()).toBe(1);
		await back.press("Enter");
		await page.waitForURL((url) => url.pathname === "/workspace/objectExplorer" && !url.search);
	} finally { await page.close(); }
}, 240_000);

test("exploration title renders its resource glyph inside the standard icon slot", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const image = page.getByRole("button", { name: "Start a new exploration", exact: true }).locator("img");
		expect(await image.evaluate(async (node) => { await node.decode(); const style = getComputedStyle(node); return [node.naturalWidth, node.naturalHeight, node.offsetWidth, node.offsetHeight, style.marginInlineStart, style.marginInlineEnd]; })).toEqual([24, 24, 14, 16, "1px", "1px"]);
		expect(await image.getAttribute("alt")).toBe("");
	} finally { await page.close(); }
}, 240_000);

test("ontology tree selects a numeric property and applies its range filter", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const tree = page.getByRole("tree", { name: "Object properties" });
		await tree.getByRole("treeitem", { name: "Age, integer", exact: true }).click();
		await page.getByRole("button", { name: "Filter Age by range" }).click();
		await page.getByRole("spinbutton", { name: "Age min value" }).fill("30");
		await page.getByRole("button", { name: "Apply filter", exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 2);
		expect(new URL(page.url()).searchParams.get("path")).toContain('"min":30');
	} finally { await page.close(); }
}, 240_000);

test("property search matches labels and types and preserves keyword filtering", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		const range = encodeURIComponent(JSON.stringify([{ kind: "range", key: "age", min: 30 }]));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people&path=${range}`);
		const tree = page.getByRole("tree", { name: "Object properties" });
		const country = tree.getByRole("treeitem", { name: "Country, string", exact: true });
		await country.waitFor();
		const search = page.getByRole("textbox", { name: "Search properties", exact: true });
		await search.fill("birth");
		expect(await tree.getByRole("treeitem").count()).toBe(2);
		expect(await tree.getByRole("treeitem", { name: "Date of birth, date", exact: true }).count()).toBe(1);
		await search.fill("integer");
		expect(await tree.getByRole("treeitem").count()).toBe(2);
		expect(await tree.getByRole("treeitem", { name: "Age, integer", exact: true }).count()).toBe(1);
		await search.fill("Ada");
		expect(await tree.getByRole("treeitem").count()).toBe(7);
		await search.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await country.locator(".gx-property-count").textContent()).toBe("1");
		await page.getByRole("button", { name: "Clear all", exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 3);
	} finally { await page.close(); }
}, 240_000);

test("property tree resets across types and restores selection from the filter path", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const tree = page.getByRole("tree", { name: "Object properties" });
		await tree.getByRole("treeitem", { name: "Country, string", exact: true }).click();
		await page.getByText("Object types", { exact: true }).click();
		await page.locator(".gx-type-row").filter({ hasText: "Places" }).click();
		await tree.getByRole("treeitem", { name: "City, string", exact: true }).waitFor();
		const longItem = tree.getByRole("treeitem", { name: `${longLabel}, string`, exact: true });
		await longItem.waitFor();
		expect(await tree.getByRole("treeitem", { selected: true }).count()).toBe(0);
		const longFit = await longItem.evaluate((el) => {
			const label = el.querySelector(".gx-property-label");
			const count = el.querySelector(".gx-property-count");
			if (!label || !count) return null;
			return { ellipsized: label.scrollWidth > label.clientWidth, rowOverflow: el.scrollWidth - el.clientWidth, countRight: count.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1 };
		});
		expect(longFit).toEqual({ ellipsized: true, rowOverflow: 0, countRight: true });
		await page.locator(".gx-type-row").filter({ hasText: "Empty type" }).click();
		await tree.getByText("No properties", { exact: true }).waitFor();
		expect(await tree.getByRole("treeitem", { name: "Object properties", exact: true }).getAttribute("aria-expanded")).toBeNull();
		const preset = encodeURIComponent(JSON.stringify([{ kind: "values", key: "country", values: ["Norway"] }]));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people&path=${preset}`);
		await tree.getByRole("treeitem", { name: "Country, string", exact: true }).waitFor();
		expect(await tree.getByRole("treeitem", { name: "Country, string", exact: true }).getAttribute("aria-selected")).toBe("true");
	} finally { await page.close(); }
}, 240_000);

test("tree keyboard collapse, roving focus, empty property and forced-color selection remain accessible", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const tree = page.getByRole("tree", { name: "Object properties" });
		const root = tree.getByRole("treeitem", { name: "Object properties", exact: true });
		expect(await root.evaluate((el) => (el as HTMLElement).innerText)).toBe("OBJECT PROPERTIES");
		await root.focus();
		await root.press("ArrowLeft");
		expect(await tree.getByRole("treeitem").count()).toBe(1);
		expect(await root.getAttribute("tabindex")).toBe("0");
		await root.press("ArrowRight");
		await root.press("End");
		const empty = tree.getByRole("treeitem", { name: "Unpopulated property, string", exact: true });
		expect(await empty.evaluate((el) => el === document.activeElement)).toBe(true);
		await empty.press("Enter");
		expect(await empty.getAttribute("aria-selected")).toBe("true");
		expect(await page.locator(".gx-facet").first().getByText("Unpopulated property", { exact: true }).count()).toBe(1);
		expect(await empty.locator(".gx-property-count").innerText()).toBe("0");
		await page.emulateMedia({ forcedColors: "active" });
		expect(await empty.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
		const countryRow = tree.getByRole("treeitem", { name: "Country, string", exact: true });
		expect(await countryRow.locator(".gx-property-coverage").evaluate((el) => {
			const bar = el.firstElementChild;
			return Boolean(bar && getComputedStyle(bar).backgroundColor !== getComputedStyle(el).backgroundColor);
		})).toBe(true);
		await empty.press("ArrowLeft");
		expect(await root.evaluate((el) => el === document.activeElement)).toBe(true);
		await root.press("d");
		expect(await tree.getByRole("treeitem", { name: "Date of birth, date", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("a");
		expect(await tree.getByRole("treeitem", { name: "Active, boolean", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("a");
		expect(await tree.getByRole("treeitem", { name: "Age, integer", exact: true }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Home");
		expect(await root.evaluate((el) => el === document.activeElement)).toBe(true);
		await root.press("Space");
		expect(await tree.getByRole("treeitem").count()).toBe(1);
		await root.press("Space");
		expect(await tree.getByRole("treeitem").count()).toBe(7);
		await root.press("ArrowDown");
		expect(await tree.locator('[tabindex="0"]').count()).toBe(1);
	} finally { await page.close(); }
}, 240_000);

test("composing keys do not collapse, select or navigate property tree items", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await open(page);
		const tree = page.getByRole("tree", { name: "Object properties" });
		const root = tree.getByRole("treeitem", { name: "Object properties", exact: true });
		await root.focus();
		for (const key of ["Enter", " "]) {
			await root.dispatchEvent("keydown", { key, isComposing: true });
			expect(await root.getAttribute("aria-expanded")).toBe("true");
			await root.dispatchEvent("keydown", { key, keyCode: 229 });
			expect(await root.getAttribute("aria-expanded")).toBe("true");
		}
		const country = tree.getByRole("treeitem", { name: "Country, string", exact: true });
		await country.focus();
		for (const key of ["Enter", " ", "ArrowLeft", "ArrowDown", "Home", "a"]) {
			await country.dispatchEvent("keydown", { key, isComposing: true });
			expect(await country.evaluate((el) => el === document.activeElement)).toBe(true);
			await country.dispatchEvent("keydown", { key, keyCode: 229 });
			expect(await country.evaluate((el) => el === document.activeElement)).toBe(true);
		}
		expect(await country.getAttribute("aria-selected")).toBe("false");
		expect(await page.locator(".gx-property-filters").getAttribute("open")).toBeNull();
		await country.press("Enter");
		expect(await country.getAttribute("aria-selected")).toBe("true");
		expect(await page.locator(".gx-property-filters").getAttribute("open")).not.toBeNull();
	} finally { await page.close(); }
}, 240_000);

test("native tree fixture capture", async () => {
	if (!process.env.EXPLORER_TREE_CAPTURE) return;
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 }, deviceScaleFactor: 1 });
	try {
		for (const state of ["before", "after"]) {
			await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people${state === "before" ? "&before" : ""}`);
			await page.locator(".gx-table tbody tr").first().waitFor();
			if (state === "after") await page.getByRole("treeitem", { name: "Country, string", exact: true }).waitFor();
			await page.evaluate(async () => { await document.fonts.load("400 11px source-sans-pro"); await document.fonts.ready; });
			await page.screenshot({ path: `${process.env.EXPLORER_TREE_CAPTURE}-${state}.png` });
			if (state === "after") {
				await page.getByRole("treeitem", { name: "Country, string", exact: true }).click();
				await page.locator(".gx-property-filters > summary").click();
				await page.screenshot({ path: `${process.env.EXPLORER_TREE_CAPTURE}-selected.png` });
			}
		}
	} finally { await page.close(); }
}, 240_000);
