import { expect, spyOn, test } from "bun:test";
import { chromium } from "playwright-core";
import { searchExplorerHome } from "../../web/gotham/explorer-home-search";
import { filterStep } from "../../web/gotham/explorer-path";
import { findSyntaxHighlight, matchesExplorerSyntax, parseExplorerSyntax } from "../../web/gotham/explorer-search-syntax";

const sampleRides = [
	{ __apiName: "rides", __primaryKey: "1", name: "Yellow cab pickup", borough: "Manhattan", driver: "Goldsmith", speed: "quick" },
	{ __apiName: "rides", __primaryKey: "2", name: "Yellow shuttle", borough: "Brooklyn", driver: "Brother", speed: "quack" },
	{ __apiName: "rides", __primaryKey: "3", name: "Green cab service", borough: "Queens", driver: "Blacksmith", speed: "qu4ck" },
	{ __apiName: "rides", __primaryKey: "4", name: "Green cab express", borough: "Manhattan", driver: "Smithy", speed: "slow" },
	{ __apiName: "rides", __primaryKey: "5", name: "Metro bus", borough: "Staten Island", driver: "Abroad", speed: "steady" },
];

const sampleType = {
	apiName: "rides",
	displayName: "Ride",
	pluralDisplayName: "Rides",
	primaryKey: "id",
	titleProperty: "name",
	properties: {
		name: { displayName: "Service", dataType: { type: "string" } },
		borough: { displayName: "Borough", dataType: { type: "string" } },
		driver: { displayName: "Driver", dataType: { type: "string" } },
		speed: { displayName: "Speed", dataType: { type: "string" } },
	},
};

test("Home search supports phrases, boolean operators, wildcards and fuzzy terms", async () => {
	const request = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: sampleRides }));
	try {
		const ids = async (query: string) => (await searchExplorerHome(query, undefined, [sampleType])).map(({ obj }) => String(obj.__primaryKey));
		expect(await ids("yellow cab")).toEqual(["1", "2", "3", "4"]);
		expect(await ids('"yellow cab"')).toEqual(["1"]);
		expect(await ids("yellow AND Brooklyn")).toEqual(["2"]);
		expect(await ids("Manhattan OR Queens")).toEqual(["1", "3", "4"]);
		expect(await ids("NOT Manhattan")).toEqual(["2", "3", "5"]);
		expect(await ids('("yellow cab" OR "green cab") AND (NOT Manhattan)')).toEqual(["3"]);
		expect(await ids("qu?ck")).toEqual(["1", "2", "3"]);
		expect(await ids("bro*")).toEqual(["2"]);
		expect(await ids("*smith")).toEqual(["1", "3"]);
		expect(await ids("*smith*")).toEqual([]);
		expect(matchesExplorerSyntax(["literal *smith* value"], parseExplorerSyntax("*smith*"))).toBe(false);
		expect(await ids('"yellow cab')).toEqual([]);
		expect(await ids("quikc~")).toEqual(["1", "2"]);
		expect(await ids("Manhattan AND")).toEqual([]);
		expect(await ids("NOT () Brooklyn")).toEqual([]);
		expect(await ids("red () AND blue")).toEqual([]);
		expect(await ids('""')).toEqual([]);
		expect(await ids("()")).toEqual([]);
		expect(findSyntaxHighlight("Goldsmith", parseExplorerSyntax("NOT (Manhattan AND NOT Goldsmith)"))).toEqual([0, 9]);
		expect(findSyntaxHighlight("Manhattan", parseExplorerSyntax("NOT (Manhattan AND NOT Goldsmith)"))).toBeUndefined();
		expect(findSyntaxHighlight("İx", parseExplorerSyntax("x"))).toEqual([1, 2]);
		expect(await ids(`${"(".repeat(5000)}quick${")".repeat(5000)}`)).toEqual(["1"]);
		expect(await ids("quick ".repeat(20000))).toEqual(["1"]);
		expect(matchesExplorerSyntax(["a".repeat(1700)], parseExplorerSyntax(`${"a".repeat(1700)}~`))).toBe(true);
		const wildcardStart = performance.now();
		expect(matchesExplorerSyntax(["a".repeat(32)], parseExplorerSyntax(`${"a*".repeat(16)}b`))).toBe(false);
		expect(performance.now() - wildcardStart).toBeLessThan(1000);
		expect(matchesExplorerSyntax(["ab"], parseExplorerSyntax("a?b"))).toBe(false);
		expect(matchesExplorerSyntax(["acb"], parseExplorerSyntax("a?b"))).toBe(true);
		expect(matchesExplorerSyntax(["a😀b"], parseExplorerSyntax("a?b"))).toBe(true);
		expect(matchesExplorerSyntax(["a*xb"], parseExplorerSyntax("a*b"))).toBe(true);
	} finally {
		request.mockRestore();
	}
});

test("Home UI highlights matched property snippets for compound boolean and wildcard queries", async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((item) => item.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text();
	const server = Bun.serve({
		port: 0,
		fetch: (request) => {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
			if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (path.endsWith("/objectTypes")) return Response.json({ data: [sampleType] });
			if (path.includes("/objects/")) return Response.json({ data: sampleRides, totalCount: String(sampleRides.length) });
			if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`, { waitUntil: "domcontentloaded" });
		const search = page.getByRole("textbox", { name: "Search objects", exact: true });
		await search.waitFor({ timeout: 15_000 });
		await search.fill('("yellow cab" OR "green cab") AND (NOT Manhattan)');
		await search.press("Enter");
		await page.locator(".gx-oe-hit").first().waitFor({ timeout: 15_000 });
		expect(await page.locator(".gx-oe-hit-title").allInnerTexts()).toEqual(["Green cab service"]);
		expect(await page.locator(".gx-oe-hit .gx-oe-mark").first().innerText()).toBe("Green cab");
		await search.fill("quikc~ AND *smith");
		await search.press("Enter");
		await page.waitForFunction(() => document.querySelector(".gx-oe-hit-title")?.textContent === "Yellow cab pickup", undefined, { timeout: 15_000 });
		expect(await page.locator(".gx-oe-hit-title").allInnerTexts()).toEqual(["Yellow cab pickup"]);
		expect(await page.locator(".gx-oe-hit-props").first().innerText()).toContain("Driver: Goldsmith");
		expect(await page.locator(".gx-oe-hit-props .gx-oe-mark").allInnerTexts()).toEqual(["Goldsmith", "quick"]);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=rides`, { waitUntil: "domcontentloaded" });
		await page.locator(".gx-table tbody tr").first().waitFor({ timeout: 15_000 });
		const propSearch = page.getByRole("textbox", { name: "Search properties", exact: true });
		await propSearch.fill("nor*");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 0, undefined, { timeout: 10_000 });
		expect(await page.getByRole("button", { name: /^Subscribe to / }).count()).toBe(0);
		await propSearch.fill("quick");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 1, undefined, { timeout: 10_000 });
		expect(await page.getByRole("button", { name: "Subscribe to Search: Rides, quick" }).count()).toBe(1);
		await propSearch.fill("NOT Manhattan");
		await page.waitForFunction(() => document.querySelectorAll(".gx-table tbody tr").length === 3, undefined, { timeout: 10_000 });
		expect(await page.getByRole("button", { name: /^Subscribe to / }).count()).toBe(0);
		await propSearch.press("Enter");
		await page.locator(".gx-xp-count", { hasText: "5 > 3" }).waitFor({ timeout: 10_000 });
		expect(await page.locator(".gx-table .gx-title-cell").allInnerTexts()).toEqual(["Yellow shuttle", "Green cab service", "Metro bus"]);
		expect(filterStep(sampleRides, { kind: "keyword", text: '"green cab" AND Queens' }).map((o) => o.__primaryKey)).toEqual(["3"]);
		const row = page.locator(".gx-table tbody tr").first();
		const move = page.getByRole("button", { name: "Move Service column", exact: true });
		const resize = page.getByRole("button", { name: "Resize Service column", exact: true });
		const order = await page.locator("th .gx-xp-sort").allTextContents();
		const originalWidth = await resize.evaluate((node) => node.closest("th")?.getBoundingClientRect().width);
		for (const init of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
			await row.dispatchEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
			expect(await row.getAttribute("aria-selected")).toBe("false");
			await move.dispatchEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...init });
			expect(await page.locator("th .gx-xp-sort").allTextContents()).toEqual(order);
			await resize.dispatchEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...init });
			expect(await resize.evaluate((node) => node.closest("th")?.getBoundingClientRect().width)).toBe(originalWidth);
		}
		await row.press("Enter");
		expect(await row.getAttribute("aria-selected")).toBe("true");
		await page.getByRole("button", { name: "Clear all", exact: true }).click();
		await page.getByRole("tab", { name: "Charts", exact: true }).click();
		const chartResize = page.getByRole("button", { name: "Resize Borough chart", exact: true });
		await chartResize.waitFor({ timeout: 10_000 });
		for (const init of [{ isComposing: true }, { isComposing: false, keyCode: 229 }]) {
			await chartResize.dispatchEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true, ...init });
			expect(await chartResize.getAttribute("aria-pressed")).toBe("false");
		}
		await chartResize.press("ArrowRight");
		expect(await chartResize.getAttribute("aria-pressed")).toBe("true");
	} finally {
		await browser.close();
		server.stop(true);
	}
}, 240_000);
