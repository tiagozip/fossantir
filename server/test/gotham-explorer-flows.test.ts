import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Browser, Page } from "playwright-core";
import { decodePath, describeStep, encodePath, filterStep, multiSortRows, nextSort, numericBuckets, removeStep, runPath, sortRows, type Step, typeAt, updateSorts } from "../../web/gotham/explorer-path";
import type { LinkType, Obj } from "../../web/gotham/api";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let browser: Browser;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_explorer_flows", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "explorer-flows-test-pass",
	});
	cookie = (await login(server.origin, "admin", "explorer-flows-test-pass")).cookie;
	const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright-core");
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	await server?.stop();
});

const openFilterValues = async (page: Page) => {
	const disclosure = page.locator(".gx-property-filters");
	if (await disclosure.count() && await disclosure.getAttribute("open") === null) await disclosure.locator(":scope > summary").click();
};

const obj = (type: string, pk: string, rest: Record<string, unknown> = {}): Obj => ({ __apiName: type, __primaryKey: pk, ...rest });

const people = [
	obj("inv_people", "P1", { name: "Anja", nationality: "Norway", org_id: "O1" }),
	obj("inv_people", "P2", { name: "Tomas", nationality: "Czechia", org_id: "O1" }),
	obj("inv_people", "P3", { name: "Mila", nationality: "Norway", org_id: "O2" }),
];
const orgs = [obj("inv_organizations", "O1", { name: "Halden" }), obj("inv_organizations", "O2", { name: "Vista" }), obj("inv_organizations", "O3", { name: "Unused" })];
const links: Record<string, LinkType[]> = {
	inv_people: [{ apiName: "organization", displayName: "Organization", objectTypeApiName: "inv_organizations", cardinality: "ONE", foreignKeyPropertyApiName: "org_id" } as LinkType],
	inv_organizations: [{ apiName: "members", displayName: "Members", objectTypeApiName: "inv_people", cardinality: "MANY" } as LinkType],
};
const loaders = {
	objects: async (type: string) => (type === "inv_people" ? people : orgs),
	links: async (type: string) => links[type] ?? [],
	linked: async () => [] as Obj[],
};

test("a filter path narrows objects step by step and reports each count", async () => {
	const path: Step[] = [
		{ kind: "values", key: "nationality", values: ["Norway"] },
		{ kind: "keyword", text: "anja" },
	];
	const result = await runPath("inv_people", path, loaders);
	expect(result.type).toBe("inv_people");
	expect(result.objs.map((o) => o.__primaryKey)).toEqual(["P1"]);
	expect(result.counts).toEqual([
		[3, 2],
		[2, 1],
	]);
	const excluded = filterStep(people, { kind: "values", key: "nationality", values: ["Norway"], exclude: true });
	expect(excluded.map((o) => o.__primaryKey)).toEqual(["P2"]);
});

test("a link step pivots the main object type through the foreign key and keeps earlier filters", async () => {
	const path: Step[] = [
		{ kind: "values", key: "nationality", values: ["Norway"] },
		{ kind: "link", link: "organization", label: "Organization", to: "inv_organizations" },
	];
	const result = await runPath("inv_people", path, loaders);
	expect(typeAt("inv_people", path)).toBe("inv_organizations");
	expect(result.type).toBe("inv_organizations");
	expect(result.objs.map((o) => o.__primaryKey).sort()).toEqual(["O1", "O2"]);
	expect(result.counts[1]).toEqual([2, 2]);

	const reverse = await runPath("inv_organizations", [
		{ kind: "values", key: "name", values: ["Halden"] },
		{ kind: "link", link: "members", label: "Members", to: "inv_people" },
	], loaders);
	expect(reverse.objs.map((o) => o.__primaryKey)).toEqual(["P1", "P2"]);
});

test("a static source constrains only the initial objects, not a pivot back to that type", async () => {
	const result = await runPath("inv_people", [
		{ kind: "link", link: "organization", label: "Organization", to: "inv_organizations" },
		{ kind: "link", link: "members", label: "Members", to: "inv_people" },
	], loaders, new Set(["P1"]));
	expect(result.objs.map((o) => o.__primaryKey)).toEqual(["P1", "P2"]);
	expect(result.counts).toEqual([[1, 1], [1, 2]]);
});

test("removing a step drops only that filter, and removing a pivot drops the steps after it", () => {
	const path: Step[] = [
		{ kind: "values", key: "nationality", values: ["Norway"] },
		{ kind: "link", link: "organization", label: "Organization", to: "inv_organizations" },
		{ kind: "values", key: "name", values: ["Halden"] },
	];
	expect(removeStep(path, 0)).toEqual([path[1], path[2]]);
	expect(removeStep(path, 1)).toEqual([path[0]]);
	expect(decodePath(encodePath(path))).toEqual(path);
	expect(decodePath("not json")).toEqual([]);
	expect(describeStep(path[0], (k) => k.toUpperCase())).toBe("Keeping objects with NATIONALITY property values matching any of Norway");
	expect(describeStep(path[1], (k) => k)).toBe("Linked Organization");
	expect(describeStep({ kind: "keyword", text: "oslo" }, (k) => k)).toBe('Keeping objects with keywords "oslo"');
});

test("clicking a column header cycles ascending, descending and off", () => {
	const title = (o: Obj) => String(o.name);
	const asc = nextSort(undefined, "name");
	expect(asc).toEqual({ key: "name", dir: "asc" });
	expect(sortRows(people, asc, title).map((o) => o.name)).toEqual(["Anja", "Mila", "Tomas"]);
	const desc = nextSort(asc, "name");
	expect(desc).toEqual({ key: "name", dir: "desc" });
	expect(sortRows(people, desc, title).map((o) => o.name)).toEqual(["Tomas", "Mila", "Anja"]);
	expect(nextSort(desc, "name")).toBeUndefined();
	expect(sortRows(people, undefined, title).map((o) => o.name)).toEqual(["Anja", "Tomas", "Mila"]);
	const missing = [obj("x", "1", { v: 2 }), obj("x", "2", {}), obj("x", "3", { v: 1 })];
	expect(sortRows(missing, { key: "v", dir: "asc" }, title).map((o) => o.__primaryKey)).toEqual(["3", "1", "2"]);
	const stacked = updateSorts(updateSorts([], "name", "desc"), "nationality", "asc");
	expect(stacked).toEqual([
		{ key: "nationality", dir: "asc" },
		{ key: "name", dir: "desc" },
	]);
	expect(multiSortRows(people, stacked, title).map((o) => o.name)).toEqual(["Tomas", "Mila", "Anja"]);
	const blanks = [obj("x", "3", { v: null, name: "C" }), obj("x", "2", { v: "", name: "B" }), obj("x", "1", { name: "A" }), obj("x", "0", { v: 1, name: "Z" })];
	const nullSorts = [{ key: "v", dir: "asc" as const }, { key: "name", dir: "asc" as const }];
	expect(multiSortRows(blanks, nullSorts, title).map((o) => o.__primaryKey)).toEqual(["0", "1", "2", "3"]);
	expect(multiSortRows([...blanks].reverse(), nullSorts, title).map((o) => o.__primaryKey)).toEqual(["0", "1", "2", "3"]);
});

test("the exploration page filters by a chart value, pivots through a link and sorts a column", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.locator(".gx-table tbody tr").count()).toBe(8);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);

		await openFilterValues(page);
		const norway = page.locator(".gx-facet .gx-hist-row", { hasText: "Norway" }).first();
		await norway.click();
		await page.locator(".gx-xp-step").first().waitFor();
		expect(await page.locator(".gx-xp-step-text").first().innerText()).toContain("property values matching any of Norway");
		await page.locator(".gx-xp-count").first().waitFor();
		expect(await page.locator(".gx-xp-count").first().innerText()).toMatch(/^Objects\s+8 > 2$/);
		expect(await page.locator(".gx-table tbody tr").count()).toBe(2);
		expect(new URL(page.url()).searchParams.get("path")).toContain("Norway");

		await page.locator(".gx-xp-link", { hasText: "Organization" }).click();
		await page.locator(".gx-xp-step").nth(1).waitFor();
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.locator(".gx-object-title").innerText()).toContain("Inv organizations");
		const names = await page.locator(".gx-table tbody tr .gx-title-cell").allInnerTexts();
		expect(names.length).toBeGreaterThan(0);
		expect(names.length).toBeLessThan(5);

		const header = page.locator(".gx-xp-sort", { hasText: "Name" }).first();
		await header.click();
		const sorted = await page.locator(".gx-table tbody tr .gx-title-cell").allInnerTexts();
		expect(sorted).toEqual([...sorted].sort((a, b) => a.localeCompare(b)));

		await page.locator(".gx-xp-step").nth(1).getByRole("button").click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 1);
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.locator(".gx-object-title").innerText()).toContain("Inv people");

		await page.getByRole("button", { name: "Clear all" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 0);
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
	} finally {
		await page.close();
	}
}, 240_000);

test("composing Enter does not commit an Explorer keyword filter", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("Anja");
		await search.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		await search.dispatchEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229 });
		expect(new URL(page.url()).searchParams.has("path")).toBe(false);
		await search.press("Enter");
		await page.locator(".gx-xp-step").first().waitFor();
		expect(new URL(page.url()).searchParams.has("path")).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("enter adds a keyword step, and undo and redo walk the path history", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const rows = () => page.locator(".gx-table tbody tr").count();
		expect(await page.getByRole("button", { name: "Undo" }).isDisabled()).toBe(true);
		await page.getByRole("button", { name: "Undo" }).locator("xpath=..").hover();
		await page.waitForTimeout(1000);
		expect(await page.locator(".bp6-tooltip", { hasText: "Undo" }).count()).toBe(0);
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("anja");
		await search.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		await page.mouse.move(0, 0);
		await page.getByRole("button", { name: "Undo" }).locator("xpath=..").hover();
		await page.locator(".bp6-tooltip", { hasText: "Undo" }).waitFor();
		expect(await page.locator(".gx-xp-step-text").first().innerText()).toBe('Keeping objects with keywords "anja"');
		expect(await search.inputValue()).toBe("");
		expect(new URL(page.url()).searchParams.has("q")).toBe(false);
		await page.getByRole("button", { name: "Undo" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		await page.getByRole("button", { name: "Redo" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await rows()).toBe(1);
		const redo = page.getByRole("button", { name: "Redo" });
		const undo = page.getByRole("button", { name: "Undo" });
		expect(await redo.isDisabled()).toBe(true);
		for (const term of ["a", "an", "anj", "nja", "ja"]) {
			await search.fill(term);
			await search.press("Enter");
		}
		expect(await page.locator(".gx-xp-step").count()).toBe(6);
		for (let i = 0; i < 5; i++) await undo.click();
		expect(await undo.isDisabled()).toBe(true);
		expect(await page.locator(".gx-xp-step-text").allTextContents()).toEqual(['Keeping objects with keywords "anja"']);
		await redo.click();
		await search.fill("vold");
		await search.press("Enter");
		expect(await redo.isDisabled()).toBe(true);
	} finally {
		await page.close();
	}
}, 240_000);

test("range steps keep numbers inside the bounds and buckets cover every value once", async () => {
	const items = [4, 9, 15, 22, 38, 41, 77, 100].map((n, i) => obj("orders", String(i), { price: n }));
	items.push(obj("orders", "x", {}));
	const kept = filterStep(items, { kind: "range", key: "price", min: 10, max: 41 });
	expect(kept.map((o) => o.price)).toEqual([15, 22, 38, 41]);
	expect(filterStep(items, { kind: "range", key: "price", min: 77 }).map((o) => o.price)).toEqual([77, 100]);
	expect(filterStep(items, { kind: "range", key: "price", max: 9 }).map((o) => o.price)).toEqual([4, 9]);
	const buckets = numericBuckets(items, "price");
	expect(buckets.reduce((sum, b) => sum + b.count, 0)).toBe(8);
	expect(buckets[0].from).toBeLessThanOrEqual(4);
	expect(buckets.at(-1)?.to).toBeGreaterThanOrEqual(100);
	expect(numericBuckets([obj("o", "1", { price: 5 })], "price")).toEqual([]);
	expect(describeStep({ kind: "range", key: "price", min: 10, max: 41 }, (k) => k)).toBe("Keeping objects with price between 10 and 41");
	expect(describeStep({ kind: "range", key: "price", min: 10 }, (k) => k)).toBe("Keeping objects with price greater than or equal to 10");
	const path: Step[] = [{ kind: "range", key: "price", min: 1, max: 2 }];
	expect(decodePath(encodePath(path))).toEqual(path);
});

test("a numeric chart switches from distribution to a single statistic without filtering", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=orders`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const count = await page.locator(".gx-table tbody tr").count();
		await page.getByRole("tab", { name: "Charts" }).click();
		const chart = page.getByRole("region", { name: "Unit price chart", exact: true });
		const configure = chart.getByRole("button", { name: "Configure Unit price chart" });
		await chart.hover();
		await configure.click();
		await page.getByRole("menuitem", { name: "Single statistic" }).hover();
		await page.getByRole("menuitem", { name: "Count", exact: true }).click();
		expect(await chart.locator("output").innerText()).toBe(String(count));
		expect(await chart.locator(".gx-hist-row").count()).toBe(0);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("returned");
		expect(await chart.locator("output").innerText()).toBe("1");
		await search.fill("");
		expect(await chart.locator("output").innerText()).toBe(String(count));
		await chart.hover();
		await configure.click();
		await page.getByRole("menuitem", { name: "Distribution", exact: true }).click();
		await chart.locator(".gx-hist-row").first().waitFor();
		expect(await chart.locator("output").count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("grouped chart statistics sort, summarize and filter by the chosen property", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=orders`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-table tbody tr").first().waitFor();
		const count = await page.locator(".gx-table tbody tr").count();
		await page.getByRole("tab", { name: "Charts" }).click();
		const chart = page.getByRole("region", { name: "Unit price chart", exact: true });
		await chart.hover();
		await chart.getByRole("button", { name: "Configure Unit price chart" }).click();
		await page.getByRole("menuitem", { name: "Statistics table" }).hover();
		await page.getByRole("menuitem", { name: "Group by Status", exact: true }).click();
		const table = chart.getByRole("table", { name: "Statistics by Status" });
		const returned = table.getByRole("row").filter({ has: page.getByRole("button", { name: "returned", exact: true }) });
		expect(await returned.locator("td").allTextContents()).toEqual(["175", "175", "175", "175", "1"]);
		await table.getByRole("button", { name: "Count", exact: true }).click();
		await table.getByRole("button", { name: "Count", exact: true }).click();
		const counts = (await table.locator("tbody td:last-child").allTextContents()).map(Number);
		expect(counts).toEqual([...counts].sort((a, b) => b - a));
		await chart.getByText("Table options", { exact: true }).click();
		await chart.getByLabel("Sum", { exact: true }).press("Space");
		expect(await table.getByRole("columnheader", { name: "Sum", exact: true }).count()).toBe(0);
		await chart.getByLabel("Sum", { exact: true }).press("Space");
		await chart.getByLabel("Show summary row").press("Space");
		expect(await table.locator("tfoot td").last().textContent()).toBe(String(count));
		await returned.locator("td").last().click();
		await page.locator(".gx-xp-step-text").filter({ hasText: "Status property values matching any of returned" }).waitFor();
		await table.getByRole("button", { name: "returned", exact: true }).waitFor();
		expect(await table.locator("tbody tr").count()).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("a numeric chart narrows the table by bucket and by typed min and max", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=orders`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const total = await page.locator(".gx-table tbody tr").count();
		await openFilterValues(page);
		const numeric = page.locator(".gx-xp-numeric", { hasText: "Unit price" }).first();
		await numeric.waitFor();
		expect(await numeric.locator(".gx-explorer-property-icon svg").count()).toBe(1);
		const textGlyph = await page.locator(".gx-facet .gx-explorer-property-icon svg path").first().getAttribute("d");
		const numberGlyph = await numeric.locator(".gx-explorer-property-icon svg path").first().getAttribute("d");
		expect(textGlyph).not.toBe(numberGlyph);
		await numeric.getByRole("button", { name: "Filter Unit price by range" }).click();
		await page.getByRole("spinbutton", { name: "Unit price min value" }).fill("100");
		await page.getByRole("button", { name: "Apply filter" }).click();
		await page.locator(".gx-xp-step").first().waitFor();
		expect(await page.locator(".gx-xp-step-text").first().innerText()).toBe("Keeping objects with Unit price greater than or equal to 100");
		await page.waitForFunction((n) => {
			const rows = document.querySelectorAll(".gx-table tbody tr").length;
			return rows > 0 && rows < n;
		}, total);
		const header = await page.locator(".gx-table thead th").allInnerTexts();
		const column = header.findIndex((h) => h.trim() === "Unit price");
		expect(column).toBeGreaterThan(0);
		const prices = await page.evaluate((i) => [...document.querySelectorAll(".gx-table tbody tr")].map((r) => Number(r.children[i]?.textContent)), column);
		expect(prices.every((p) => p >= 100)).toBe(true);
		await page.locator(".gx-xp-numeric", { hasText: "Unit price" }).locator(".gx-hist-row").first().click();
		await page.waitForFunction(() => /^Keeping objects with Unit price from .+ up to /.test(document.querySelector(".gx-xp-step-text")?.textContent ?? ""));
		expect(await page.locator(".gx-xp-step").count()).toBe(1);
		await page.getByRole("button", { name: "Clear all" }).click();
		await page.waitForFunction((n) => document.querySelectorAll(".gx-table tbody tr").length === n, total);
	} finally {
		await page.close();
	}
}, 240_000);

test("range popover rejects impossible bounds and closes after applying valid bounds", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=orders`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await openFilterValues(page);
		const range = page.getByRole("button", { name: "Filter Unit price by range" });
		await range.click();
		const min = page.getByRole("spinbutton", { name: "Unit price min value" });
		const max = page.getByRole("spinbutton", { name: "Unit price max value" });
		await min.fill("100");
		await max.fill("-");
		expect(await page.getByRole("button", { name: "Apply filter" }).isDisabled()).toBe(true);
		await max.press("Enter");
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		await max.fill("20");
		expect(await page.getByRole("button", { name: "Apply filter" }).isDisabled()).toBe(true);
		await max.fill("200");
		await max.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		await max.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 1);
		await page.getByRole("spinbutton", { name: "Unit price min value" }).waitFor({ state: "hidden" });
		expect(await page.getByRole("spinbutton", { name: "Unit price min value" }).isVisible()).toBe(false);
		expect(await page.locator(".gx-xp-step-text").first().innerText()).toBe("Keeping objects with Unit price between 100 and 200");
		await page.reload();
		await openFilterValues(page);
		await range.click();
		expect(await min.inputValue()).toBe("100");
		expect(await max.inputValue()).toBe("200");
		await max.fill("150");
		await max.press("Escape");
		await min.waitFor({ state: "hidden" });
		await range.click();
		expect(await max.inputValue()).toBe("200");
		await min.press("Escape");
	} finally {
		await page.close();
	}
}, 240_000);

test("an exploration saves as a compass resource with its object type and filter path", async () => {
	const call = (path: string, init: RequestInit = {}) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, origin: server.origin, "content-type": "application/json" } });
	const created = await call("/gotham/api/v1/explorations", {
		method: "POST",
		body: JSON.stringify({
			title: "Norwegian directors",
			objectType: "inv_people",
			path: [
				{ kind: "values", key: "nationality", values: ["Norway"] },
				{ kind: "nonsense", key: "x" },
			],
			mode: "junk",
			owner: "someone-else",
		}),
	}).then((r) => r.json());
	expect(created.id).toMatch(/^ri\.gotham-artifact\.0-0\.object-exploration\./);
	expect(created.objectType).toBe("inv_people");
	expect(created.path).toEqual([{ kind: "values", key: "nationality", values: ["Norway"] }]);
	expect(created.mode).toBe("exploration");
	expect(created.owner).not.toBe("someone-else");

	const listed = await call("/gotham/api/v1/explorations").then((r) => r.json());
	expect(listed.data.map((e: { id: string }) => e.id)).toContain(created.id);

	const updated = await call(`/gotham/api/v1/explorations/${created.id}`, {
		method: "PUT",
		body: JSON.stringify({ path: [{ kind: "link", link: "organization", label: "Organization", to: "inv_organizations" }] }),
	}).then((r) => r.json());
	expect(updated.path).toEqual([{ kind: "link", link: "organization", label: "Organization", to: "inv_organizations" }]);
	expect(updated.objectType).toBe("inv_people");

	const children = await call("/compass/api/folders/ri.compass.main.folder.home/children").then((r) => r.json());
	const row = (children.values ?? children.children ?? []).find((c: { rid: string }) => c.rid === created.id);
	expect(row?.name).toBe("Norwegian directors");

	const actions = await call("/compass/api/registry/actions").then((r) => r.json());
	const list = Array.isArray(actions) ? actions : (actions.values ?? actions.actions ?? []);
	const action = list.find((a: { match: string }) => a.match?.includes("object-exploration"));
	expect(action.url).toBe("/objectExplorer?exploration={rid}");

	expect((await call(`/gotham/api/v1/explorations/${created.id}`, { method: "DELETE" })).status).toBeLessThan(300);
	expect((await call(`/gotham/api/v1/explorations/${created.id}`)).status).toBe(404);
});

test("saving from the toolbar keeps the exploration in the url and reopens it", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await openFilterValues(page);
		await page.locator(".gx-facet .gx-hist-row", { hasText: "Norway" }).first().click();
		await page.locator(".gx-xp-step").first().waitFor();
		await page.getByRole("button", { name: "Save as" }).click();
		await page.getByRole("textbox", { name: "Exploration name" }).fill("Saved from the toolbar");
		await page.getByRole("button", { name: "Save exploration" }).click();
		await page.waitForFunction(() => new URLSearchParams(location.search).has("exploration"));
		const rid = new URL(page.url()).searchParams.get("exploration") ?? "";
		expect(rid).toContain("object-exploration");
		expect(await page.getByRole("button", { name: "Save", exact: true }).isVisible()).toBe(true);
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		const name = page.getByRole("textbox", { name: "Exploration name" });
		await name.waitFor();
		expect(await name.inputValue()).toBe("Saved from the toolbar");
		await page.getByRole("button", { name: "Save exploration", exact: true }).click();
		await name.waitFor({ state: "hidden" });
		expect(new URL(page.url()).searchParams.get("exploration")).toBe(rid);

		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_events`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Explorations" }).click();
		await page.getByRole("menuitem", { name: /Saved from the toolbar/ }).click();
		await page.waitForFunction((r) => new URLSearchParams(location.search).get("exploration") === r, rid);
		await page.locator(".gx-xp-step").first().waitFor();
		expect(await page.locator(".gx-xp-step-text").first().innerText()).toContain("matching any of Norway");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 2);
		expect(await page.locator(".gx-object-title").innerText()).toContain("Inv people");
		await page.evaluate((id) => {
			history.pushState(null, "", `/workspace/objectExplorer?exploration=${encodeURIComponent(id)}&type=inv_people&path=${encodeURIComponent("[]")}`);
			dispatchEvent(new PopStateEvent("popstate"));
		}, rid);
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
		await page.reload();
		await page.getByRole("button", { name: "Save", exact: true }).waitFor();
		await page.waitForFunction(() => !!document.querySelector(".gx-table tbody tr"));
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		expect(await page.locator(".gx-table tbody tr").count()).toBe(8);
		await page.goBack();
		await page.locator(".gx-xp-step-text", { hasText: "matching any of Norway" }).waitFor({ timeout: 5000 });
		expect(await page.locator(".gx-table tbody tr").count()).toBeLessThanOrEqual(2);
		await page.getByRole("button", { name: "Clear all", exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(new URL(page.url()).searchParams.get("path")).toBe("[]");
		await page.reload();
		await page.getByRole("button", { name: "Save", exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		await page.evaluate(() => { const next = new URL(location.href); next.searchParams.set("q", "Joris"); history.replaceState(null, "", next); });
		await page.reload();
		const query = page.getByRole("textbox", { name: "Search properties" });
		await page.getByRole("button", { name: "Save", exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await query.inputValue()).toBe("Joris");
		expect(await page.locator(".gx-table tbody tr .gx-title-cell").innerText()).toBe("Joris Bakker");
		await page.evaluate(() => { history.pushState(null, "", "/workspace/objectExplorer?type=inv_people"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 0 && document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(await page.getByRole("button", { name: "Save as", exact: true }).isVisible()).toBe(true);
		expect(await page.locator(".gx-xp-title").innerText()).not.toContain("Saved from the toolbar");
	} finally {
		await page.close();
	}
}, 240_000);

test("late saved exploration response cannot reopen after history leaves the file", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	let release = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/gotham/api/v1/explorations/held-file", async (route) => {
			await held;
			await route.fulfill({ json: { id: "held-file", title: "Late file", objectType: "inv_people", path: [{ kind: "keyword", text: "Anja" }] } });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?exploration=held-file`);
		await page.getByText("Loading exploration").first().waitFor();
		await page.evaluate(() => { history.pushState(null, "", "/workspace/objectExplorer?type=inv_people"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.locator(".gx-table tbody tr").first().waitFor();
		release();
		await page.waitForTimeout(200);
		expect(new URL(page.url()).searchParams.has("exploration")).toBe(false);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		expect(await page.getByRole("button", { name: "Save as", exact: true }).isVisible()).toBe(true);
	} finally {
		release();
		await page.close();
	}
}, 240_000);

test("charts can be removed, added back and dragged into a new order, and the layout survives a reload", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("tab", { name: "Charts" }).click();
		const titles = () => page.locator(".gx-charts .gx-xp-slot .gx-section-title > span:first-child").allInnerTexts();
		await page.locator(".gx-xp-slot").first().waitFor();
		const first = await titles();
		expect(first.length).toBeGreaterThan(1);

		const gone = first[0];
		await page.getByRole("button", { name: `Remove ${gone} chart` }).click({ force: true });
		await page.waitForFunction((n) => document.querySelectorAll(".gx-xp-slot").length === n, first.length - 1);
		expect(await titles()).toEqual(first.slice(1));

		await page.getByRole("button", { name: "Add chart" }).click();
		await page.getByRole("textbox", { name: "Search chart properties" }).fill(gone.slice(0, 3));
		await page.getByRole("menuitem", { name: gone }).click();
		await page.waitForFunction((n) => document.querySelectorAll(".gx-xp-slot").length === n, first.length);
		expect((await titles()).at(-1)).toBe(gone);

		const before = await titles();
		const source = page.locator(".gx-xp-slot").last();
		const target = page.locator(".gx-xp-slot").first();
		await source.locator(".gx-hist-row").first().dragTo(target);
		expect(await titles()).toEqual(before);
		await source.locator(".gx-section-title").dragTo(target);
		await page.waitForFunction((t) => document.querySelector(".gx-xp-slot .gx-section-title > span")?.textContent === t, before.at(-1));
		expect(await titles()).toEqual([before.at(-1) as string, ...before.slice(0, -1)]);

		await target.locator(".gx-section-title").dragTo(source);
		expect(await titles()).toEqual(before);
		const moved = (await titles())[0];
		await page.getByRole("button", { name: `Move ${moved} chart later` }).focus();
		expect(await page.getByRole("button", { name: `Move ${moved} chart later` }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.getByRole("button", { name: `Move ${moved} chart later` }).click();
		await page.waitForFunction((t) => document.querySelectorAll(".gx-xp-slot .gx-section-title > span:first-child")[1]?.textContent === t, moved);
		expect((await titles())[1]).toBe(moved);
		expect(await page.getByRole("button", { name: `Move ${(await titles())[0]} chart earlier` }).isDisabled()).toBe(true);

		const arranged = await titles();
		const resize = page.getByRole("button", { name: `Resize ${arranged[0]} chart` });
		const initialWidth = await page.locator(".gx-xp-slot").first().evaluate((slot) => slot.getBoundingClientRect().width);
		const handle = await resize.boundingBox();
		if (!handle) throw new Error("Missing chart resize handle");
		await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
		await page.mouse.down();
		await page.mouse.move(handle.x + 160, handle.y + handle.height / 2, { steps: 5 });
		await page.keyboard.press("Escape");
		await page.mouse.up();
		expect(await resize.getAttribute("aria-pressed")).toBe("false");
		await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
		await page.mouse.down();
		await page.mouse.move(handle.x + 160, handle.y + handle.height / 2, { steps: 5 });
		await page.mouse.up();
		expect(await titles()).toEqual(arranged);
		expect(await page.locator(".gx-xp-dragging").count()).toBe(0);
		expect(await resize.getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator(".gx-xp-slot").first().evaluate((slot) => slot.getBoundingClientRect().width)).toBeGreaterThan(initialWidth * 1.8);
		expect(await page.locator(".gx-xp-slot").first().evaluate((slot) => getComputedStyle(slot).gridColumnStart)).toContain("span 2");
		await page.reload();
		await page.getByRole("tab", { name: "Charts" }).click();
		await page.locator(".gx-xp-slot").first().waitFor();
		expect(await titles()).toEqual(arranged);
		const restoredResize = page.getByRole("button", { name: `Resize ${arranged[0]} chart` });
		expect(await restoredResize.getAttribute("aria-pressed")).toBe("true");
		await page.setViewportSize({ width: 480, height: 653 });
		expect(await page.locator(".gx-xp-slot").first().evaluate((slot) => getComputedStyle(slot).gridColumnStart)).toBe("auto");
		await page.setViewportSize({ width: 1600, height: 900 });
		const wideHandle = await restoredResize.boundingBox();
		if (!wideHandle) throw new Error("Missing wide chart resize handle");
		await page.mouse.move(wideHandle.x + wideHandle.width / 2, wideHandle.y + wideHandle.height / 2);
		await page.mouse.down();
		await page.mouse.move(wideHandle.x - 120, wideHandle.y + wideHandle.height / 2, { steps: 5 });
		await page.mouse.up();
		expect(await restoredResize.getAttribute("aria-pressed")).toBe("false");
		expect(await page.locator(".gx-xp-slot").first().evaluate((slot) => slot.getBoundingClientRect().width)).toBeCloseTo(initialWidth, 0);
		await restoredResize.focus();
		await page.keyboard.press("ArrowRight");
		expect(await restoredResize.getAttribute("aria-pressed")).toBe("true");
		await page.keyboard.press("ArrowLeft");
		expect(await restoredResize.getAttribute("aria-pressed")).toBe("false");
	} finally {
		await page.close();
	}
}, 240_000);

test("new exploration resets the path and the open file, and the source row sits above the filter path", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const order = await page.evaluate(() => {
			const source = document.querySelector(".gx-xp-source")?.getBoundingClientRect().top ?? 0;
			const heading = [...document.querySelectorAll(".gx-xp .gx-section-title")].find((e) => e.textContent?.startsWith("Filter path"))?.getBoundingClientRect().top ?? 0;
			return source > 0 && source < heading;
		});
		expect(order).toBe(true);
		await openFilterValues(page);
		await page.locator(".gx-facet .gx-hist-row", { hasText: "Norway" }).first().click();
		await page.locator(".gx-xp-step").first().waitFor();
		await page.getByRole("button", { name: "Save as" }).click();
		await page.getByRole("textbox", { name: "Exploration name" }).fill("Reset me");
		await page.getByRole("button", { name: "Save exploration" }).click();
		await page.waitForFunction(() => new URLSearchParams(location.search).has("exploration"));
		expect(await page.locator(".gx-xp-title").innerText()).toBe("Reset me");
		await page.getByRole("button", { name: "Start a new exploration" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 0);
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(new URL(page.url()).searchParams.has("exploration")).toBe(false);
		expect(new URL(page.url()).searchParams.has("path")).toBe(false);
		expect(await page.getByRole("button", { name: "Save as", exact: true }).isVisible()).toBe(true);
		await openFilterValues(page);
		await page.locator(".gx-facet .gx-hist-row", { hasText: "Norway" }).first().click();
		await page.locator(".gx-xp-step").first().waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 0 && document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(new URL(page.url()).searchParams.has("path")).toBe(false);
		expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(true);
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.locator(".gx-oe-card").count()).toBeGreaterThan(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("pending saved list cannot be overwritten by Enter before its results load", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	let release = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	let writes = 0;
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/gotham/api/v1/explorations/pending-list", (route) => {
			if (route.request().method() === "PUT") { writes++; return route.fulfill({ json: { ...route.request().postDataJSON(), id: "pending-list" } }); }
			return route.fulfill({ json: { id: "pending-list", title: "Keep these", mode: "list", objectType: "inv_people", path: [], objects: ["P1", "P2"] } });
		});
		await page.route("**/api/v2/ontologies/fossantir/objects/inv_people?*", async (route) => { if (route.request().url().includes("pageSize=1000")) await held; await route.continue(); });
		await page.goto(`${server.origin}/workspace/objectExplorer?exploration=pending-list`);
		await page.getByRole("button", { name: "Save", exact: true }).waitFor();
		await page.getByRole("button", { name: "Save", exact: true }).click();
		const input = page.getByRole("textbox", { name: "Exploration name" });
		await input.waitFor();
		expect(await page.getByRole("button", { name: "Save as list" }).isDisabled()).toBe(true);
		await input.press("Enter");
		expect(writes).toBe(0);
		release();
		await page.locator(".gx-table tbody tr").first().waitFor();
		const write = page.waitForRequest((request) => request.method() === "PUT" && request.url().endsWith("/explorations/pending-list"));
		await input.press("Enter");
		expect((await write).postDataJSON().objects).toEqual(["P1", "P2"]);
		expect(writes).toBe(1);
	} finally {
		release();
		await page.close();
	}
}, 240_000);

test("browser navigation to a different object type clears undo and redo history", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await openFilterValues(page);
		await page.locator(".gx-facet .gx-hist-row", { hasText: "Norway" }).first().click();
		await page.locator(".gx-xp-step").first().waitFor();
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		await page.getByRole("button", { name: "Redo", exact: true }).waitFor();
		await page.evaluate(() => { history.pushState(null, "", "/workspace/objectExplorer?type=inv_events"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.getByRole("button", { name: "New exploration", exact: true }).waitFor();
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.getByRole("button", { name: "Undo", exact: true }).isDisabled()).toBe(true);
		expect(await page.getByRole("button", { name: "Redo", exact: true }).isDisabled()).toBe(true);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("malformed steps are dropped on decode and by the exploration cleaner", async () => {
	const bad = [
		{ kind: "values", key: "x" },
		{ kind: "values", key: "x", values: [1] },
		{ kind: "keyword" },
		{ kind: "range", key: "x" },
		{ kind: "range", key: "x", min: "3" },
		{ kind: "link", link: "a" },
		null,
		"x",
	];
	const good: Step[] = [
		{ kind: "values", key: "x", values: ["a"] },
		{ kind: "keyword", text: "q" },
		{ kind: "range", key: "n", min: 1 },
		{ kind: "link", link: "a", label: "A", to: "b" },
	];
	expect(decodePath(JSON.stringify([...bad, ...good]))).toEqual(good);
	const { cleanExploration } = await import("../lib/gotham-exploration");
	expect((cleanExploration({ objectType: "inv_people", path: [...bad, ...good] }) as { path: Step[] }).path).toEqual(good);
});

test("a clicked bucket keeps exactly the objects the bucket counted, and huge floats cannot hang the buckets", () => {
	const items = Array.from({ length: 9 }, (_, i) => obj("o", String(i), { v: i }));
	const buckets = numericBuckets(items, "v", 8);
	for (const b of buckets) {
		const kept = filterStep(items, { kind: "range", key: "v", min: b.from, max: b.to, maxExclusive: true });
		expect(kept.length).toBe(b.count);
	}
	expect(describeStep({ kind: "range", key: "v", min: 2, max: 4, maxExclusive: true }, (k) => k)).toBe("Keeping objects with v from 2 up to 4");
	const huge = [1e16, 1e16 + 2, 1e16 + 4].map((n, i) => obj("o", String(i), { v: n }));
	expect(numericBuckets(huge, "v").length).toBeLessThanOrEqual(32);
});

test("a pivot with two reverse links picks the one with the same link type rid, and refuses to guess otherwise", async () => {
	const a = [obj("a", "1", {}), obj("a", "2", {})];
	const b = [obj("b", "x", { first: "1", second: "2" }), obj("b", "y", { first: "2", second: "1" })];
	const forward = { apiName: "bs", displayName: "Bs", objectTypeApiName: "b", cardinality: "MANY", linkTypeRid: "rid-second" } as LinkType;
	const withRid: Record<string, LinkType[]> = {
		a: [forward],
		b: [
			{ apiName: "fa", displayName: "A", objectTypeApiName: "a", cardinality: "ONE", foreignKeyPropertyApiName: "first", linkTypeRid: "rid-first" } as LinkType,
			{ apiName: "sa", displayName: "A", objectTypeApiName: "a", cardinality: "ONE", foreignKeyPropertyApiName: "second", linkTypeRid: "rid-second" } as LinkType,
		],
	};
	const make = (links: Record<string, LinkType[]>) => ({ objects: async (t: string) => (t === "a" ? a : b), links: async (t: string) => links[t] ?? [], linked: async () => [] as Obj[] });
	const step: Step[] = [{ kind: "values", key: "__primaryKey", values: [] }];
	expect(step.length).toBe(1);
	const picked = await runPath("a", [{ kind: "link", link: "bs", label: "Bs", to: "b" }], make(withRid));
	expect(picked.objs.map((o) => o.__primaryKey).sort()).toEqual(["x", "y"]);
	const onlyFirst = await runPath("a", [{ kind: "link", link: "bs", label: "Bs", to: "b" }], make({ a: [{ ...forward, linkTypeRid: undefined }], b: withRid.b.map((l) => ({ ...l, linkTypeRid: undefined })) }));
	expect(onlyFirst.objs).toEqual([]);
});

test("select all completes a partial selection and clears only visible rows", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		const rows = page.locator(".gx-table tbody tr");
		await rows.first().waitFor();
		await rows.first().locator(".bp6-control-indicator").click();
		const all = page.getByRole("checkbox", { name: "Select all" });
		expect(await all.isChecked()).toBe(false);
		expect(await all.evaluate((input) => (input as HTMLInputElement).indeterminate)).toBe(true);
		await page.getByRole("button", { name: "Collapse selection preview" }).click();
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		expect(await rows.locator(".gx-check input:checked").count()).toBe(await rows.count());
		expect(await page.getByRole("complementary", { name: "Selection preview" }).count()).toBe(1);
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("Anja");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await all.isChecked()).toBe(true);
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		expect(await rows.locator(".gx-check input:checked").count()).toBe(0);
		await search.fill("");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 8);
		expect(await rows.locator(".gx-check input:checked").count()).toBe(7);
	} finally {
		await page.close();
	}
}, 240_000);

test("non-title cells select real preview values and at most twenty selected cards", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/api/v2/ontologies/fossantir/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "preview_records", displayName: "Record", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, detail: { displayName: "Detail", dataType: { type: "string" } } } }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [] } });
			return route.fulfill({ json: { data: Array.from({ length: 25 }, (_, index) => ({ __apiName: "preview_records", __primaryKey: String(index), name: `Record ${index}`, detail: `Value ${index}` })), totalCount: "25" } });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=preview_records`);
		const rows = page.locator(".gx-table tbody tr");
		await rows.first().waitFor();
		await rows.first().locator("td").last().click();
		const preview = page.getByRole("complementary", { name: "Selection preview" });
		await preview.waitFor();
		expect(page.url()).toContain("type=preview_records");
		expect(await rows.first().getAttribute("aria-selected")).toBe("true");
		expect(await preview.locator("h3").innerText()).toBe("Record 0");
		expect(await preview.locator(".gx-xp-preview-property").last().innerText()).toContain("Value 0");
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		const cards = preview.getByRole("group", { name: "Selected objects" }).getByRole("button");
		expect(await cards.count()).toBe(20);
		expect(await preview.locator(".gx-section-title").innerText()).toContain("(25)");
		expect(await cards.first().getAttribute("aria-pressed")).toBe("true");
		await cards.last().click();
		expect(await cards.last().getAttribute("aria-pressed")).toBe("true");
		expect(await cards.first().getAttribute("aria-pressed")).toBe("false");
		expect(await preview.locator("h3").innerText()).toBe("Record 19");
		expect(await preview.locator(".gx-xp-preview-property").last().innerText()).toContain("Value 19");
		const mode = preview.getByRole("combobox", { name: "Preview mode" });
		await mode.selectOption({ label: "Compare objects" });
		const first = preview.getByRole("region", { name: "First object view" });
		const second = preview.getByRole("region", { name: "Second object view" });
		expect(await first.locator("h3").innerText()).toBe("Record 19");
		expect(await second.locator("h3").innerText()).toBe("Record 0");
		await second.getByRole("button", { name: "Record 3", exact: true }).click();
		await first.getByRole("button", { name: "Record 2", exact: true }).click();
		expect(await second.locator(".gx-xp-preview-property").last().innerText()).toContain("Value 3");
		expect(await first.locator(".gx-xp-preview-property").last().innerText()).toContain("Value 2");
		await mode.selectOption({ label: "Object view" });
		expect(await preview.locator("h3").innerText()).toBe("Record 2");
		await page.getByRole("button", { name: "Collapse selection preview" }).click();
		await rows.last().locator("td").last().click();
		expect(await preview.count()).toBe(0);
		await rows.last().locator("td").last().click();
		await preview.waitFor();
		expect(await preview.locator("h3").innerText()).toBe("Record 24");
		expect(await cards.count()).toBe(20);
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		expect(await preview.count()).toBe(0);
		await page.getByRole("button", { name: "Sort by Title", exact: true }).click();
		await page.getByRole("button", { name: "Sort by Title", exact: true }).click();
		const firstTitle = await rows.first().locator(".gx-title-cell").innerText();
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		await preview.waitFor();
		expect(await preview.locator("h3").innerText()).toBe(firstTitle);
		expect(await cards.first().innerText()).toBe(firstTitle);
	} finally {
		await page.close();
	}
}, 240_000);

test("scrolling Results loads the remaining rows without changing the selection", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/api/v2/ontologies/fossantir/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "many_records", displayName: "Record", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } } } }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [] } });
			return route.fulfill({ json: { data: Array.from({ length: 350 }, (_, index) => ({ __apiName: "many_records", __primaryKey: String(index), name: `Record ${index}` })), totalCount: "350" } });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=many_records`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.locator(".gx-table tbody tr").count()).toBe(300);
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		const selectionCount = page.getByRole("complementary", { name: "Selection preview" }).locator(".gx-section-title");
		expect(await selectionCount.innerText()).toContain("(300)");
		await page.locator(".gx-table-wrap").evaluate((pane) => pane.scrollTo(0, pane.scrollHeight));
		await page.getByRole("link", { name: "Record 349", exact: true }).waitFor({ timeout: 5000 });
		expect(await page.locator(".gx-table tbody tr").count()).toBe(350);
		expect(await selectionCount.innerText()).toContain("(300)");
		expect(await page.getByLabel("Select all", { exact: true }).evaluate((input) => (input as HTMLInputElement).indeterminate)).toBe(true);
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		expect(await selectionCount.innerText()).toContain("(350)");
		await page.locator(".gx-table thead .bp6-control-indicator").click();
		expect(await page.getByRole("complementary", { name: "Selection preview" }).count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("moving a property column retains the loaded Results rows while a sort is active", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/api/v2/ontologies/fossantir/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "many_records", displayName: "Record", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, detail: { displayName: "Detail", dataType: { type: "string" } } } }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [] } });
			return route.fulfill({ json: { data: Array.from({ length: 350 }, (_, index) => ({ __apiName: "many_records", __primaryKey: String(index), name: `Record ${index}`, detail: `Detail ${index}` })), totalCount: "350" } });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=many_records`, { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		await page.getByRole("button", { name: "Sort by Title" }).click();
		const table = page.locator(".gx-table tbody tr");
		await page.locator(".gx-table-wrap").evaluate((pane) => pane.scrollTo(0, pane.scrollHeight));
		await page.getByRole("link", { name: "Record 99", exact: true }).waitFor();
		expect(await table.count()).toBe(350);
		await page.locator(".gx-table-wrap").evaluate((pane) => pane.scrollTo(0, 0));
		await page.getByRole("button", { name: "Move Name column" }).press("ArrowRight");
		expect(await page.locator(".gx-table thead .gx-xp-sort").allTextContents()).toEqual(["Title", "Detail", "Name"]);
		expect(await table.count()).toBe(350);
		expect(await page.getByRole("columnheader").filter({ has: page.getByRole("button", { name: "Sort by Title" }) }).getAttribute("aria-sort")).toBe("ascending");
	} finally {
		await page.close();
	}
}, 240_000);

test("row selection opens a preview while the title opens the object view", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		const row = page.locator(".gx-table tbody tr").first();
		await row.waitFor();
		await row.focus();
		await page.keyboard.press("Space");
		await page.waitForFunction(() => document.querySelector(".gx-table tbody tr")?.classList.contains("gx-selected"));
		expect(await row.getAttribute("aria-selected")).toBe("true");
		expect(await page.getByRole("complementary", { name: "Selection preview" }).count()).toBe(1);
		expect(await page.getByRole("button", { name: "Add to graph" }).isDisabled()).toBe(false);
		await page.getByRole("button", { name: "Collapse selection preview" }).focus();
		await page.keyboard.press("Enter");
		expect(await page.getByRole("complementary", { name: "Selection preview" }).count()).toBe(0);
		expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
		await row.locator(".gx-check .bp6-control-indicator").click();
		await row.locator(".gx-check .bp6-control-indicator").click();
		await page.getByRole("complementary", { name: "Selection preview" }).waitFor();
		expect(await page.getByRole("complementary", { name: "Selection preview" }).count()).toBe(1);
		await page.locator(".gx-table tbody tr").nth(1).locator(".gx-check .bp6-control-indicator").click();
		expect(await page.getByRole("group", { name: "Selected objects" }).getByRole("button").count()).toBe(2);
		await page.getByRole("group", { name: "Selected objects" }).getByRole("button").nth(1).click();
		expect(await page.locator(".gx-xp-preview-details h3").textContent()).toBe(await page.locator(".gx-table tbody tr").nth(1).locator(".gx-title-cell").textContent());
		await page.getByRole("textbox", { name: "Search properties" }).fill("not-an-object");
		await page.getByRole("heading", { name: "No matching objects" }).waitFor();
		await page.getByRole("textbox", { name: "Search properties" }).fill("Joris");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await page.getByRole("complementary", { name: "Selection preview" }).locator(".gx-section-title").innerText()).toContain("(2)");
		await page.getByRole("textbox", { name: "Search properties" }).fill("");
		await page.getByRole("group", { name: "Selected objects" }).waitFor();
		expect(await page.getByRole("group", { name: "Selected objects" }).getByRole("button").count()).toBe(2);
		await page.setViewportSize({ width: 480, height: 653 });
		const previewBounds = await page.locator(".gx-xp-selection-preview").evaluate((pane) => {
			const header = pane.querySelector<HTMLElement>(".gx-section-title");
			const button = pane.querySelector("button");
			return { width: header?.clientWidth, scroll: header?.scrollWidth, right: pane.getBoundingClientRect().right, buttonRight: button?.getBoundingClientRect().right };
		});
		expect(previewBounds.scroll).toBe(previewBounds.width);
		expect(previewBounds.buttonRight).toBeLessThanOrEqual(previewBounds.right);
		await page.setViewportSize({ width: 1600, height: 900 });
		const opened = page.waitForEvent("popup");
		await row.locator(".gx-title-cell a").click({ modifiers: ["Control"] });
		const popup = await opened;
		await popup.waitForURL(/\/workspace\/dossier\?object=inv_people\//);
		expect(page.url()).toContain("/workspace/objectExplorer");
		await popup.close();
		await row.locator(".gx-title-cell a").click();
		await page.waitForURL(/\/workspace\/dossier\?object=inv_people\//);
	} finally {
		await page.close();
	}
}, 240_000);

test("internal explorer routes notify the shell after replacement without replaying history", async () => {
	const page = await browser.newPage();
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const events = await page.evaluateHandle(() => {
			const seen: string[] = [];
			addEventListener("gotham:route", () => seen.push(location.pathname + location.search));
			addEventListener("popstate", () => seen.push("popstate"));
			return seen;
		});
		const initial = await page.evaluate(() => history.length);
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		for (const query of ["alpha", "beta"]) {
			await box.fill(query);
			await box.press("Enter");
		}
		await page.locator(".gx-oe-clear").click();
		await page.locator(".gx-oe-card").first().click();
		await page.locator(".gx-table tbody tr").first().waitFor();
		const typeUrl = new URL(page.url());
		expect(typeUrl.searchParams.has("type")).toBe(true);
		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("alpha");
		await search.press("Enter");
		const pathUrl = new URL(page.url());
		expect(pathUrl.searchParams.get("path")).toContain("alpha");
		expect(await events.jsonValue()).toEqual(["/workspace/objectExplorer?q=alpha", "/workspace/objectExplorer?q=beta", "/workspace/objectExplorer", "popstate", pathUrl.pathname + pathUrl.search]);
		expect(await page.evaluate(() => history.length)).toBe(initial + 1);
		await page.getByRole("button", { name: "Start a new exploration" }).click();
		expect(await events.jsonValue()).toEqual(["/workspace/objectExplorer?q=alpha", "/workspace/objectExplorer?q=beta", "/workspace/objectExplorer", "popstate", pathUrl.pathname + pathUrl.search, typeUrl.pathname + typeUrl.search]);
	} finally {
		await page.close();
	}
}, 240_000);

test("composing Enter does not submit the Home search form", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		const input = page.getByRole("textbox", { name: "Search objects", exact: true });
		await input.waitFor();
		await input.focus();
		const session = await page.context().newCDPSession(page);
		await session.send("Input.imeSetComposition", { text: "Anja", selectionStart: 4, selectionEnd: 4 });
		await page.keyboard.press("Enter");
		expect(new URL(page.url()).searchParams.has("q")).toBe(false);
		expect(await input.inputValue()).toBe("Anja");
		await session.send("Input.insertText", { text: "Anja" });
		await input.press("Enter");
		expect(new URL(page.url()).searchParams.get("q")).toBe("Anja");
	} finally {
		await page.close();
	}
}, 240_000);

test("Home search restores the URL query after browser Back and Forward", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?q=Anja`);
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.waitFor();
		expect(await box.inputValue()).toBe("Anja");
		await page.locator(".gx-oe-hit", { hasText: "Anja Vold" }).first().waitFor();
		await page.evaluate(() => history.pushState(null, "", "/workspace/objectExplorer?q=Joris"));
		await page.evaluate(() => dispatchEvent(new PopStateEvent("popstate")));
		expect(await box.inputValue()).toBe("Joris");
		await page.locator(".gx-oe-hit", { hasText: "Joris Bakker" }).first().waitFor();
		expect(await page.locator(".gx-oe-hit", { hasText: "Anja Vold" }).count()).toBe(0);
		await page.goBack();
		expect(await box.inputValue()).toBe("Anja");
		await page.locator(".gx-oe-hit", { hasText: "Anja Vold" }).first().waitFor();
		expect(await page.locator(".gx-oe-hit", { hasText: "Joris Bakker" }).count()).toBe(0);
		await page.goForward();
		expect(await box.inputValue()).toBe("Joris");
		await page.locator(".gx-oe-hit", { hasText: "Joris Bakker" }).first().waitFor();
		expect(await page.locator(".gx-oe-hit", { hasText: "Anja Vold" }).count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("Home type preview closes when browser history restores another search", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		await page.getByRole("button", { name: "Preview object type" }).first().click();
		await page.locator(".gx-oe-pv").waitFor();
		await page.evaluate(() => { history.pushState(null, "", "/workspace/objectExplorer?q=Anja"); dispatchEvent(new PopStateEvent("popstate")); });
		await page.locator(".gx-oe-hit", { hasText: "Anja Vold" }).first().waitFor();
		expect(await page.locator(".gx-oe-pv").count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("a slow earlier home search cannot overwrite the results of a later one", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		let slow = true;
		await page.route("**/api/v2/ontologies/fossantir/objects/**", async (route) => {
			if (slow) await new Promise((r) => setTimeout(r, 2500));
			await route.continue();
		});
		await page.goto(`${server.origin}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const box = page.getByRole("textbox", { name: "Search objects", exact: true });
		await box.fill("norway");
		await box.press("Enter");
		await page.waitForTimeout(150);
		slow = false;
		await box.fill("halden");
		await box.press("Enter");
		await page.locator(".gx-oe-hit", { hasText: "Halden" }).first().waitFor();
		await page.waitForTimeout(3200);
		const titles = await page.locator(".gx-oe-hit-title").allInnerTexts();
		expect(titles.length).toBeGreaterThan(0);
		expect(titles.every((t) => t.toLowerCase().includes("halden") || !t.toLowerCase().includes("norway"))).toBe(true);
		expect(await page.locator(".gx-oe-hit", { hasText: "Anja Vold" }).count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("a simple keyword search exposes subscribe and hides it once the path becomes compound", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.getByRole("button", { name: /^Subscribe to / }).count()).toBe(0);

		const search = page.getByRole("textbox", { name: "Search properties" });
		await search.fill("norway");
		await search.press("Enter");
		const subscribe = page.getByRole("button", { name: "Subscribe to Search: Inv people, norway", exact: true });
		await subscribe.waitFor();
		await page.waitForFunction(() => !document.querySelector('button[aria-label="Subscribe to Search: Inv people, norway"]')?.hasAttribute("disabled"));
		await subscribe.click();
		const unsubscribe = page.getByRole("button", { name: "Unsubscribe from Search: Inv people, norway", exact: true });
		await unsubscribe.waitFor();

		const list = await fetch(`${server.origin}/gotham/api/v1/subscriptions`, { headers: { cookie, origin: server.origin } }).then((r) => r.json());
		expect(list.data).toContainEqual(expect.objectContaining({ alertType: "search", objectType: "inv_people", query: "norway" }));

		await search.fill("anja");
		await search.press("Enter");
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 2);
		expect(await page.getByRole("button", { name: /Search: Inv people, norway/ }).count()).toBe(0);

		await page.getByRole("button", { name: "Remove step 2" }).click();
		await unsubscribe.waitFor();
		await unsubscribe.click();
		await subscribe.waitFor();
	} finally {
		await page.close();
	}
}, 240_000);

test("the column header menu hides and restores columns and the choice survives a reload", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const headers = () => page.locator(".gx-table thead .gx-xp-sort").allInnerTexts();
		await page.getByRole("button", { name: "Sort by Role" }).waitFor();
		expect(await headers()).toContain("Role");
		const roleOptions = page.getByRole("button", { name: "Role column options" });
		await roleOptions.click({ timeout: 5000 });
		await page.getByRole("menuitem", { name: "Sort descending" }).click();
		expect(await page.getByRole("columnheader").filter({ has: roleOptions }).getAttribute("aria-sort")).toBe("descending");
		const roles = await page.locator(".gx-table tbody tr").evaluateAll((rows) => {
			const headers = [...document.querySelectorAll(".gx-table thead th")];
			const index = headers.findIndex((header) => header.querySelector('[aria-label="Role column options"]'));
			return rows.map((row) => row.children[index]?.textContent ?? "");
		});
		expect(roles).toEqual([...roles].sort((a, b) => b.localeCompare(a)));
		await page.getByRole("menuitem", { name: "Sort descending" }).waitFor({ state: "detached" });
		await roleOptions.press("Enter");
		await page.getByRole("menuitem", { name: "Hide this column" }).waitFor();
		await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-portal"));
		await page.keyboard.press("Escape");
		await page.getByRole("menuitem", { name: "Hide this column" }).waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Role column options");
		expect(await roleOptions.evaluate((button) => document.activeElement === button)).toBe(true);
		await roleOptions.press("Enter");
		await page.getByRole("menuitem", { name: "Hide this column" }).click();
		await page.waitForFunction(() => ![...document.querySelectorAll(".gx-table thead .gx-xp-sort")].some((b) => b.textContent === "Role"));
		expect(await page.locator(".gx-table tbody td", { hasText: "accountant" }).count()).toBe(0);

		await page.reload();
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		expect(await headers()).not.toContain("Role");

		await page.getByRole("button", { name: "Sort by Title" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Configure columns" }).hover();
		await page.getByRole("textbox", { name: "Search columns" }).fill("rol");
		await page.getByRole("menuitem", { name: "Role", exact: true }).click();
		await page.waitForFunction(() => [...document.querySelectorAll(".gx-table thead .gx-xp-sort")].some((b) => b.textContent === "Role"));
		expect(await page.locator(".gx-table tbody td", { hasText: "accountant" }).count()).toBe(1);
		expect(await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.explorer.columns.inv_people") ?? "[]"))).toContain("role");
	} finally {
		await page.close();
	}
}, 240_000);

test("dragging a property header reorders its column and preserves values after reload", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const titles = () => page.locator(".gx-table thead .gx-xp-sort").allInnerTexts();
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		const before = await titles();
		const first = page.locator(".gx-table tbody tr").first();
		const firstValue = await first.locator("td").nth(before.indexOf("Role") + 1).innerText();
		await page.getByRole("button", { name: "Move Role column" }).dragTo(page.getByRole("columnheader").filter({ has: page.getByRole("button", { name: "Sort by Name" }) }));
		await page.waitForFunction(() => [...document.querySelectorAll(".gx-table thead .gx-xp-sort")].map((b) => b.textContent).indexOf("Role") < [...document.querySelectorAll(".gx-table thead .gx-xp-sort")].map((b) => b.textContent).indexOf("Name"));
		const after = await titles();
		expect(after.indexOf("Role")).toBe(before.indexOf("Name"));
		expect(after[0]).toBe("Title");
		expect(await first.locator("td").nth(after.indexOf("Role") + 1).innerText()).toBe(firstValue);
		await page.reload();
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		expect(await titles()).toEqual(after);
		const roleIndex = after.indexOf("Role");
		const handle = page.getByRole("button", { name: "Move Role column" });
		await handle.press("ArrowRight");
		await page.waitForFunction((index) => [...document.querySelectorAll(".gx-table thead .gx-xp-sort")][index + 1]?.textContent === "Role", roleIndex);
		const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gotham.explorer.columns.inv_people") ?? "[]"));
		expect(stored.indexOf("role")).toBe(roleIndex);
		expect(await handle.evaluate((button) => document.activeElement === button)).toBe(true);
		for (const edge of ["bottom", "top"]) {
			await page.getByRole("button", { name: "Role column options" }).click();
			await page.getByRole("menuitem", { name: "Configure columns" }).hover();
			await page.getByRole("menuitem", { name: `Move to ${edge}`, exact: true }).click();
			await page.getByRole("menuitem", { name: `Move to ${edge}`, exact: true }).waitFor({ state: "detached" });
			const ordered = await titles();
			expect(ordered[0]).toBe("Title");
			expect(edge === "top" ? ordered[1] : ordered.at(-1)).toBe("Role");
			expect(await first.locator("td").nth(ordered.indexOf("Role") + 1).innerText()).toBe(firstValue);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("forward column drag inserts before its target and survives reload", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`, { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Move Name column" }).waitFor();
		const titles = () => page.locator(".gx-table thead .gx-xp-sort").allInnerTexts();
		const before = await titles();
		const target = before.at(-1);
		if (!target || target === "Name") throw new Error("Missing forward column drop target");
		await page.getByRole("button", { name: "Move Name column" }).dragTo(page.getByRole("columnheader").filter({ has: page.getByRole("button", { name: `Sort by ${target}` }) }));
		const dropped = await titles();
		expect(dropped.indexOf("Name")).toBe(dropped.indexOf(target) - 1);
		expect(await page.locator(".gx-table tbody tr").first().locator("td").nth(dropped.indexOf("Name") + 1).innerText()).toBeTruthy();
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		expect(await titles()).toEqual(dropped);
	} finally {
		await page.close();
	}
}, 240_000);

test("results text wrap toggles from column configuration and persists per object type", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const cell = page.locator(".gx-table tbody tr .gx-title-cell").first();
		expect(await cell.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
		await page.getByRole("button", { name: "Title column options" }).click();
		await page.getByRole("menuitem", { name: "Configure columns" }).hover();
		const toggle = page.getByRole("menuitemcheckbox", { name: "Don't truncate text in this table" });
		expect(await toggle.getAttribute("aria-checked")).toBe("false");
		await toggle.click();
		expect(await cell.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("normal");
		expect(await cell.evaluate((el) => getComputedStyle(el).overflowWrap)).toBe("anywhere");
		await page.keyboard.press("Escape");
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await cell.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("normal");
		await page.getByRole("button", { name: "Title column options" }).click();
		await page.getByRole("menuitem", { name: "Configure columns" }).hover();
		const restored = page.getByRole("menuitemcheckbox", { name: "Don't truncate text in this table" });
		expect(await restored.getAttribute("aria-checked")).toBe("true");
		await restored.click();
		expect(await cell.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe("nowrap");
	} finally {
		await page.close();
	}
}, 240_000);

test("column options Escape followed immediately by Tab stays outside the closing menu", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const trigger = page.getByRole("button", { name: "Title column options" });
		for (let attempt = 0; attempt < 20; attempt++) {
			await trigger.click();
			await page.getByRole("menuitem", { name: "Configure columns" }).waitFor();
			await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-portal"));
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(150);
			const state = await page.evaluate(() => ({ inPortal: !!document.activeElement?.closest(".bp6-portal"), open: !!document.querySelector(".bp6-popover-open .gx-xp-column-menu") }));
			expect(state.inPortal).toBe(false);
			expect(state.open).toBe(false);
			await page.getByRole("menuitem", { name: "Configure columns" }).waitFor({ state: "detached" });
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("Results header context menu Escape and immediate Tab leave its closing portal", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const trigger = page.getByRole("button", { name: "Sort by Title" });
		for (let attempt = 0; attempt < 10; attempt++) {
			await trigger.click({ button: "right" });
			const menu = page.getByRole("menuitem", { name: "Sort ascending" });
			await menu.waitFor();
			await menu.focus();
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(150);
			expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("right-clicking another Results header moves the open context menu in one gesture", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const title = page.getByRole("button", { name: "Sort by Title" });
		const name = page.getByRole("button", { name: "Sort by Nationality" });
		const point = await name.boundingBox();
		if (!point) throw new Error("Missing Nationality header");
		await title.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Freeze 2 columns" }).waitFor();
		await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2, { button: "right" });
		await page.getByRole("menuitem", { name: "Hide this column" }).waitFor();
		await page.getByRole("menuitem", { name: "Hide this column" }).click();
		expect(await page.getByRole("button", { name: "Sort by Nationality" }).count()).toBe(0);
		const other = page.getByRole("button", { name: "Sort by Role" });
		await other.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Hide this column" }).waitFor();
		await page.mouse.click(20, 400, { button: "right" });
		await page.getByRole("menuitem", { name: "Hide this column" }).waitFor({ state: "hidden" });
		expect(await page.locator(".bp6-context-menu-popover").count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("the column configuration submenu stays inside a short viewport", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 160 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Title column options" }).click();
		await page.getByRole("menuitem", { name: "Configure columns" }).hover();
		await page.getByRole("textbox", { name: "Search columns" }).waitFor();
		const bounds = await page.locator(".bp6-popover").evaluateAll((nodes) => nodes.map((node) => {
			const box = node.getBoundingClientRect();
			return { top: box.top, bottom: box.bottom, left: box.left, right: box.right };
		}));
		for (const box of bounds) {
			expect(box.top).toBeGreaterThanOrEqual(-1);
			expect(box.bottom).toBeLessThanOrEqual(161);
			expect(box.left).toBeGreaterThanOrEqual(-1);
			expect(box.right).toBeLessThanOrEqual(1162);
		}
	} finally {
		await page.close();
	}
}, 240_000);

test("long property headers keep their options reachable and wrapped values stay readable", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	const label = "Property label ".repeat(40);
	const value = "unbrokenvalue".repeat(80);
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/api/v2/ontologies/fossantir/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [] } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "wrap_records", displayName: "Record", primaryKey: "id", titleProperty: "name", properties: { name: { displayName: "Name", dataType: { type: "string" } }, details: { displayName: label, dataType: { type: "string" } } } }] } });
			return route.fulfill({ json: { data: [{ __apiName: "wrap_records", __primaryKey: "one", name: "One record", details: value }], totalCount: "1" } });
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=wrap_records`);
		const header = page.getByRole("button", { name: `Sort by ${label}`, exact: true });
		await header.waitFor();
		expect(await header.evaluate((button) => button.getBoundingClientRect().width)).toBeLessThanOrEqual(240);
		expect(await header.getAttribute("title")).toBe(label);
		const options = page.getByRole("button", { name: `${label} column options`, exact: true });
		await options.click();
		await page.getByRole("menuitem", { name: "Configure columns" }).hover();
		await page.getByRole("menuitemcheckbox", { name: "Don't truncate text in this table" }).click();
		const cell = page.locator(".gx-table tbody td").filter({ hasText: value });
		const bounds = await cell.evaluate((el) => ({ width: el.clientWidth, scrollWidth: el.scrollWidth, height: el.clientHeight, lineHeight: Number.parseFloat(getComputedStyle(el).lineHeight) }));
		expect(bounds.scrollWidth).toBeLessThanOrEqual(bounds.width);
		expect(bounds.height).toBeGreaterThan(bounds.lineHeight * 2);
		expect(await cell.innerText()).toBe(value);
	} finally {
		await page.close();
	}
}, 240_000);

test("column resizing moves the header and cells together and persists through reload", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		const handle = page.getByRole("button", { name: "Resize Name column" });
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		await handle.waitFor();
		const header = page.getByRole("columnheader").filter({ has: handle });
		const width = () => header.evaluate((el) => el.getBoundingClientRect().width);
		const before = await width();
		const bounds = await handle.boundingBox();
		if (!bounds) throw new Error("Missing resize handle");
		await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		await page.mouse.down();
		await page.mouse.move(bounds.x + bounds.width / 2 + 80, bounds.y + bounds.height / 2, { steps: 5 });
		expect(await width()).toBeGreaterThan(before + 60);
		await page.keyboard.press("Escape");
		await page.mouse.up();
		expect(await width()).toBeCloseTo(before, 0);
		expect(await page.evaluate(() => localStorage.getItem("gotham.explorer.widths.inv_people"))).toBeNull();
		await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		await page.mouse.down();
		await page.mouse.move(bounds.x + bounds.width / 2 + 80, bounds.y + bounds.height / 2, { steps: 5 });
		await page.mouse.up();
		const resized = await width();
		const index = await header.evaluate((el) => (el as HTMLTableCellElement).cellIndex);
		const cell = page.locator(".gx-table tbody tr").first().locator("td").nth(index);
		expect(await cell.evaluate((el) => el.getBoundingClientRect().width)).toBe(resized);
		await page.reload({ waitUntil: "domcontentloaded" });
		await handle.waitFor();
		expect(await width()).toBe(resized);
		await handle.press("ArrowLeft");
		expect(await width()).toBeLessThan(resized);
	} finally {
		await page.close();
	}
}, 240_000);

test("freezing columns keeps the leftmost header and cells visible while scrolling", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.addInitScript(() => localStorage.setItem("gotham.explorer.widths.inv_people", JSON.stringify({ role: 860 })));
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		const options = page.getByRole("button", { name: "Title column options" });
		await options.click();
		await page.getByRole("menuitem", { name: "Freeze 2 columns" }).click();
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		const table = page.locator(".gx-table");
		const positions = () => table.evaluate((el) => {
			const header = el.querySelector("thead tr");
			const row = el.querySelector("tbody tr");
			if (!header || !row) throw new Error("Missing results");
			return [header.children[0], header.children[1], header.children[2], row.children[0], row.children[1]].map((cell) => cell.getBoundingClientRect().left);
		});
		const before = await positions();
		const wrap = page.locator(".gx-table-wrap");
		await wrap.evaluate((el) => { el.scrollLeft = 96; });
		const after = await positions();
		expect(after[0]).toBeCloseTo(before[0], 0);
		expect(after[1]).toBeCloseTo(before[1], 0);
		expect(after[2]).toBeLessThan(before[2] - 48);
		expect(after[3]).toBeCloseTo(before[3], 0);
		expect(after[4]).toBeCloseTo(before[4], 0);
		await page.reload({ waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		await page.waitForFunction(() => document.querySelector<HTMLElement>(".gx-table thead th")?.style.left === "0px");
		const restored = await positions();
		await wrap.evaluate((el) => { el.scrollLeft = 96; });
		const rescrolled = await positions();
		expect(rescrolled[0]).toBeCloseTo(restored[0], 0);
		expect(rescrolled[1]).toBeCloseTo(restored[1], 0);
		await options.click();
		await page.getByRole("menuitem", { name: "Unfreeze columns" }).click();
		expect(await page.evaluate(() => localStorage.getItem("gotham.explorer.freeze.inv_people"))).toBe("0");
		const released = await positions();
		expect(released[0]).toBeLessThan(rescrolled[0] - 48);
	} finally {
		await page.close();
	}
}, 240_000);

test("sorting multiple columns gives precedence to the latest column and clears all sorts", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.getByRole("button", { name: "Sort by Name" }).waitFor();
		await page.getByRole("button", { name: "Name column options" }).click();
		await page.getByRole("menuitem", { name: "Sort descending" }).click();
		await page.getByRole("button", { name: "Sort by Nationality" }).click();
		const nameHeader = page.getByRole("columnheader").filter({ has: page.getByRole("button", { name: "Sort by Name" }) });
		const nationalityHeader = page.getByRole("columnheader").filter({ has: page.getByRole("button", { name: "Sort by Nationality" }) });
		expect(await nationalityHeader.getAttribute("aria-sort")).toBe("ascending");
		expect(await nameHeader.getAttribute("aria-sort")).toBe("descending");
		expect(await nameHeader.getByLabel("Sort priority 2").innerText()).toBe("2");
		const pairs = await page.locator(".gx-table tbody tr").evaluateAll((rows) => {
			const headers = [...document.querySelectorAll(".gx-table thead th")];
			const natIdx = headers.findIndex((header) => header.querySelector('[aria-label="Sort by Nationality"]'));
			const nameIdx = headers.findIndex((header) => header.querySelector('[aria-label="Sort by Name"]'));
			return rows.map((row) => [row.children[natIdx]?.textContent ?? "", row.children[nameIdx]?.textContent ?? ""] as [string, string]);
		});
		const expected = [...pairs].sort((a, b) => a[0].localeCompare(b[0]) || b[1].localeCompare(a[1]));
		expect(pairs).toEqual(expected);
		await page.getByRole("button", { name: "Nationality column options" }).click();
		await page.getByRole("menuitem", { name: "Clear all sorts" }).click();
		expect(await nationalityHeader.getAttribute("aria-sort")).toBe("none");
		expect(await nameHeader.getAttribute("aria-sort")).toBe("none");
		expect(await nameHeader.getByLabel("Sort priority 2").count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("listograms reveal every value then collapse back to the first five", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("tab", { name: "Charts" }).click();
		await page.getByRole("button", { name: "Add chart" }).click();
		await page.getByRole("menuitem", { name: "Name", exact: true }).click();
		const chart = page.getByRole("region", { name: "Name chart" });
		await chart.waitFor();
		expect(await chart.locator(".gx-hist-row").count()).toBe(5);
		const more = chart.getByRole("button", { name: "Show more Name values" });
		expect(await more.getAttribute("aria-expanded")).toBe("false");
		await more.click();
		expect(await chart.locator(".gx-hist-row").count()).toBe(8);
		const names = await chart.locator(".gx-hist-label").allInnerTexts();
		await chart.hover();
		await chart.getByRole("button", { name: "Configure Name chart" }).click();
		await page.getByRole("menuitem", { name: "Value descending" }).click();
		expect(await chart.locator(".gx-hist-label").allInnerTexts()).toEqual([...names].sort((a, b) => b.localeCompare(a)));
		const less = chart.getByRole("button", { name: "Show less Name values" });
		expect(await less.getAttribute("aria-expanded")).toBe("true");
		await less.click();
		expect(await chart.locator(".gx-hist-row").count()).toBe(5);
		await more.click();
		await chart.locator(".gx-hist-row", { hasText: "Ilse de Wit" }).click();
		await chart.locator(".gx-hist-row", { hasText: "Anja Vold" }).click();
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		expect(await chart.locator('.gx-hist-row[aria-pressed="true"]').count()).toBe(2);
		await chart.getByRole("button", { name: "Apply filter", exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 1);
		expect(await page.locator(".gx-xp-step-text").first().innerText()).toContain("Ilse de Wit, Anja Vold");
		await page.locator(".gx-xp-count", { hasText: "8 > 2" }).waitFor();
		await page.getByRole("button", { name: "Undo", exact: true }).click();
		const ilse = chart.locator(".gx-hist-row", { hasText: "Ilse de Wit" });
		await ilse.click();
		await chart.locator(".gx-hist-row", { hasText: "Anja Vold" }).click();
		await ilse.click();
		await chart.getByRole("combobox", { name: "Filter selected values" }).selectOption("exclude");
		expect(await ilse.getAttribute("aria-pressed")).toBe("false");
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
		await chart.getByRole("button", { name: "Apply filter", exact: true }).click();
		await page.locator(".gx-xp-count", { hasText: "8 > 7" }).waitFor();
		expect(await page.locator(".gx-xp-step-text").allInnerTexts()).toEqual(["Removing objects with Name property values matching any of Anja Vold"]);
	} finally {
		await page.close();
	}
}, 240_000);

test("composing Enter in the Save name does not write a file", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	let writes = 0;
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/gotham/api/v1/explorations", (route) => { if (route.request().method() === "POST") writes++; return route.continue(); });
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Save as", exact: true }).click();
		const name = page.getByRole("textbox", { name: "Exploration name" });
		await name.fill("Composition draft");
		await name.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
		expect(writes).toBe(0);
		expect(new URL(page.url()).searchParams.has("exploration")).toBe(false);
		await name.press("Enter");
		await page.waitForFunction(() => new URLSearchParams(location.search).has("exploration"));
		expect(writes).toBe(1);
	} finally {
		await page.close();
	}
}, 240_000);

test("a failed save can be retried and repeated submit while pending creates one file", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	let writes = 0;
	let release = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.route("**/gotham/api/v1/explorations", async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			writes++;
			if (writes === 1) return route.fulfill({ status: 503, body: "unavailable" });
			await held;
			return route.continue();
		});
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Save as", exact: true }).click();
		const name = page.getByRole("textbox", { name: "Exploration name" });
		await name.fill("Retry this exploration");
		await name.press("Enter");
		await page.getByRole("alert").filter({ hasText: "Could not save. Try again." }).waitFor();
		expect(await name.inputValue()).toBe("Retry this exploration");
		await name.press("Enter");
		await page.waitForFunction(() => (document.querySelector('button[aria-label="Save exploration"]') as HTMLButtonElement | null)?.disabled || !!document.querySelector('.gx-xp-save .bp6-spinner'));
		await name.press("Enter");
		expect(writes).toBe(2);
		release();
		await page.waitForFunction(() => new URLSearchParams(location.search).has("exploration"));
		const list = await fetch(`${server.origin}/gotham/api/v1/explorations`, { headers: { cookie, origin: server.origin } }).then((r) => r.json());
		expect(list.data.filter((x: { title: string }) => x.title === "Retry this exploration")).toHaveLength(1);
	} finally {
		release();
		await page.close();
	}
}, 240_000);

test("a static list saves selected objects and reopens only those objects", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		const picked = await page.locator(".gx-table tbody tr .gx-title-cell").evaluateAll((cells) => cells.slice(0, 2).map((c) => c.textContent));
		await page.locator(".gx-table tbody tr").nth(0).locator(".bp6-control-indicator").click();
		await page.locator(".gx-table tbody tr").nth(1).locator(".bp6-control-indicator").click();
		await page.getByRole("textbox", { name: "Search properties" }).fill("Joris");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await page.getByRole("button", { name: "Add to graph" }).isDisabled()).toBe(false);
		await page.getByRole("button", { name: "Save as", exact: true }).click();
		await page.getByText("A list keeps the selected objects, not the filter path.").waitFor();
		await page.getByRole("textbox", { name: "Exploration name" }).fill("Two witnesses");
		await page.getByRole("button", { name: "Save as list" }).click();
		await page.waitForFunction(() => new URLSearchParams(location.search).has("exploration"));
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 2);
		const rid = new URL(page.url()).searchParams.get("exploration") ?? "";
		const stored = await fetch(`${server.origin}/gotham/api/v1/explorations/${encodeURIComponent(rid)}`, { headers: { cookie, origin: server.origin } }).then((r) => r.json());
		expect(stored).toMatchObject({ mode: "list", objectType: "inv_people", path: [] });
		expect(stored.objects).toHaveLength(2);

		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_events`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		await page.getByRole("button", { name: "Explorations" }).click();
		await page.getByRole("menuitem", { name: /Two witnesses/ }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 2);
		expect((await page.locator(".gx-table tbody tr .gx-title-cell").allTextContents()).sort()).toEqual([...picked].sort());
		expect(await page.locator(".gx-xp-source").innerText()).toContain("Source: Two witnesses");
		expect(await page.locator(".gx-xp-source span").getAttribute("title")).toBe("Source: Two witnesses");
		await page.getByRole("textbox", { name: "Search properties" }).fill(String(picked[0]));
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1);
		expect(await page.getByRole("button", { name: /^Subscribe to / }).count()).toBe(0);
	} finally {
		await page.close();
	}
}, 240_000);

test("filters added after a pivot leave earlier property filters intact", async () => {
	const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
	try {
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.split("=")[1], url: server.origin }]);
		const prePivotPath = encodePath([
			{ kind: "values", key: "org_id", values: ["O1", "O2"] },
			{ kind: "link", link: "events", label: "Events", to: "inv_events" },
		]);
		await page.goto(`${server.origin}/workspace/objectExplorer?type=inv_people&path=${encodeURIComponent(prePivotPath)}`);
		await page.locator(".gx-table tbody tr").first().waitFor();
		expect(await page.locator(".gx-xp-step").count()).toBe(2);

		await openFilterValues(page);
		const orgFacet = page.locator(".gx-facet", { hasText: "Org id" }).first();
		await orgFacet.locator(".gx-hist-row", { hasText: "O3" }).first().click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 3);
		const decoded = decodePath(new URL(page.url()).searchParams.get("path"));
		expect(decoded[0]).toEqual({ kind: "values", key: "org_id", values: ["O1", "O2"] });
		expect(decoded[1]).toEqual({ kind: "link", link: "events", label: "Events", to: "inv_events" });
		expect(decoded[2]).toEqual({ kind: "values", key: "org_id", values: ["O3"] });

		await orgFacet.getByRole("button", { name: "Clear" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gx-xp-step").length === 2);
		expect(decodePath(new URL(page.url()).searchParams.get("path"))[0]).toEqual({ kind: "values", key: "org_id", values: ["O1", "O2"] });
	} finally {
		await page.close();
	}
}, 240_000);
