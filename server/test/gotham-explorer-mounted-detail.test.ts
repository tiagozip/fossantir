import { afterAll, beforeAll, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright-core";

const name = "RelatedOrganization".repeat(12);
const types = ["people", "organizations"].map((apiName) => ({ apiName, displayName: apiName === "organizations" ? name : apiName, primaryKey: "id", titleProperty: "name", description: apiName === "people" ? name : undefined, properties: { name: { dataType: { type: "string" } }, height: { displayName: name, dataType: { type: "double" } }, region: { dataType: { type: "string" } } } }));
let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
	const root = `${import.meta.dir}/../..`;
	const built = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/explorer-detail.tsx`], target: "browser" });
	expect(built.success).toBe(true);
	const output = built.outputs.find((output) => output.path.endsWith(".js"));
	if (!output) throw new Error("Missing Explorer build output");
	const js = await output.text();
	const fonts = [[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"], [600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"], [700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"]] as const;
	const css = await Bun.file(`${root}/node_modules/@blueprintjs/core/lib/css/blueprint.css`).text() + await Bun.file(`${root}/web/gotham/gotham.css`).text() + fonts.map(([weight, hash]) => `@font-face{font-family:source-sans-pro;font-weight:${weight};src:url(/fonts/${hash}.woff2)}`).join("");
	server = Bun.serve({ port: 0, fetch: (request) => {
		const path = new URL(request.url).pathname;
		if (path === "/app.js") return new Response(js, { headers: { "content-type": "application/javascript" } });
		if (path === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
		const font = fonts.find(([, hash]) => path === `/fonts/${hash}.woff2`);
		if (font) return new Response(Bun.file(`${root}/bundles/frontend/${font[1]}.woff2`), { headers: { "content-type": "font/woff2" } });
		if (path.endsWith("/objectTypes")) return Response.json({ data: types });
		if (path.endsWith("/people/outgoingLinkTypes")) return Response.json({ data: [{ apiName: "related", displayName: name, objectTypeApiName: "organizations", foreignKeyPropertyApiName: "organization" }] });
		if (path.endsWith("/outgoingLinkTypes")) return Response.json({ data: [] });
		if (path.includes("/objects/")) return Response.json({ data: [{ __apiName: "people", __primaryKey: "one", name: "Example", height: 1800000, organization: "one", region: `${name} North` }, { __apiName: "people", __primaryKey: "two", name: "Second", height: 1900000, organization: "one", region: `${name} South` }, { __apiName: "people", __primaryKey: "three", name: "Third", height: 1800000, organization: "one", region: `${name} North` }], totalCount: "3" });
		if (path.startsWith("/gotham/api/")) return Response.json({ data: [] });
		return new Response('<html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
	} });
	browser = await chromium.launch();
}, 240_000);

afterAll(async () => {
	await browser?.close();
	server?.stop(true);
});

const openExploration = async (page: Page) => {
	const path = encodeURIComponent(JSON.stringify([{ kind: "keyword", text: "Example" }]));
	await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people&path=${path}`);
	await page.evaluate(() => document.fonts.ready);
};

test("renders compact Source, filter count and Results labels", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await openExploration(page);
		expect(await page.evaluate(() => document.fonts.check("13px source-sans-pro"))).toBe(true);
		const sourceLabel = page.locator(".gx-xp-source > span[title]");
		expect(await sourceLabel.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).color])).toEqual(["10px", "rgb(143, 153, 168)"]);
		const filterHeader = page.locator(".gx-xp-source + .gx-section-title");
		await filterHeader.waitFor();
		expect(await filterHeader.evaluate((el) => {
			const s = getComputedStyle(el);
			return [s.backgroundColor, s.borderTopColor, s.borderBottomColor];
		})).toEqual(["rgb(37, 42, 49)", "rgb(57, 62, 68)", "rgb(18, 20, 24)"]);
		const heading = page.locator(".gx-xp-source + .gx-section-title > span:first-child");
		await heading.waitFor();
		const headingStyle = await heading.evaluate((el) => ({ color: getComputedStyle(el).color, size: getComputedStyle(el).fontSize, height: el.getBoundingClientRect().height, lineHeight: Number.parseFloat(getComputedStyle(el).lineHeight) }));
		expect(headingStyle.color).toBe("rgb(143, 153, 168)");
		expect(headingStyle.size).toBe("10px");
		expect(headingStyle.height).toBeLessThan(headingStyle.lineHeight * 1.5);
		const stepGlyph = page.locator(".gx-xp-step-head > .gx-icon");
		expect(await stepGlyph.evaluate((el) => getComputedStyle(el).fill)).toBe("rgb(171, 179, 191)");
		expect(await stepGlyph.getAttribute("width")).toBe("12");
		const actions = page.locator(".gx-xp-source + .gx-section-title .gx-xp-actions");
		expect(await actions.locator("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent))).toEqual(["Clear all", "Undo", "Redo"]);
		const clear = actions.getByRole("button", { name: "Clear all" });
		expect(await clear.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).color])).toEqual(["10px", "rgb(138, 188, 255)"]);
		expect(await clear.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(24);
		const stepCount = page.locator(".gx-xp-step .gx-xp-count");
		await stepCount.getByText("3 > 1", { exact: true }).waitFor();
		expect(await stepCount.getByText("Objects", { exact: true }).evaluate((el) => [getComputedStyle(el).paddingInlineStart, getComputedStyle(el).color])).toEqual(["4px", "rgb(143, 153, 168)"]);
		expect(await stepCount.getByText("3 > 1", { exact: true }).evaluate((el) => [getComputedStyle(el).paddingInlineEnd, getComputedStyle(el).color])).toEqual(["0px", "rgb(171, 179, 191)"]);
		const footer = page.locator(".gx-explorer-results-foot");
		const resultLabel = footer.getByText("Results", { exact: true });
		expect(await resultLabel.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).color])).toEqual(["10px", "rgb(143, 153, 168)"]);
		expect(await footer.getByRole("button", { name: "View results (1)", exact: true }).evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
		const valuePath = encodeURIComponent(JSON.stringify([{ kind: "values", key: "region", values: [`${name} North`] }]));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?type=people&path=${valuePath}`);
		expect(await stepGlyph.getAttribute("width")).toBe("14");
		expect(await stepGlyph.evaluate((el) => getComputedStyle(el).transform)).toBe("matrix(1, 0, 0, 1, 1, 0)");
		const remove = page.getByRole("button", { name: "Remove step 1" });
		expect(await remove.locator("svg").getAttribute("width")).toBe("10");
		expect(await remove.locator(".bp6-icon-cross").evaluate((el) => getComputedStyle(el).transform)).toBe("matrix(1, 0, 0, 1, -1, 0)");
		await remove.click();
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("keeps Clear all keyboard-operable and visible in forced colors", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 }, forcedColors: "active" });
	try {
		await openExploration(page);
		const clear = page.getByRole("button", { name: "Clear all", exact: true });
		const search = page.getByRole("textbox", { name: "Search properties" });
		await clear.focus();
		expect(await clear.evaluate((el) => el === document.activeElement && el.getBoundingClientRect().height >= 24)).toBe(true);
		const color = await clear.evaluate((el) => getComputedStyle(el).color);
		const background = await clear.evaluate((el) => getComputedStyle(el.parentElement?.parentElement ?? el).backgroundColor);
		expect(color).not.toBe(background);
		await page.keyboard.press("Enter");
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
		expect(await page.locator(".gx-xp-step").count()).toBe(0);
	} finally {
		await page.close();
	}
});

test("keeps Explorer histogram bars distinct in forced colors", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 }, forcedColors: "active" });
	try {
		await openExploration(page);
		await page.getByRole("button", { name: "Clear all" }).click();
		expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
		const hasDistinctFill = (el: Element) => {
			const bar = el.firstElementChild;
			return Boolean(bar && getComputedStyle(bar).backgroundColor !== getComputedStyle(el).backgroundColor);
		};
		const filters = page.locator(".gx-property-filters > summary");
		if (await filters.count()) await filters.click();
		const railTrack = page.locator(".gx-explorer .gx-facet .gx-hist-track").first();
		expect(await railTrack.evaluate(hasDistinctFill)).toBe(true);
		await page.getByRole("tab", { name: "Charts" }).click();
		const chartTrack = page.locator(".gx-explorer .gx-chart-card .gx-hist-track").first();
		expect(await chartTrack.evaluate(hasDistinctFill)).toBe(true);
	} finally {
		await page.close();
	}
});

test("shows a keyboard focus indicator on property search in the standard theme", async () => {
	const page = await browser.newPage({ forcedColors: "none" });
	try {
		await openExploration(page);
		const search = page.getByRole("textbox", { name: "Search properties" });
		await page.keyboard.press("Tab");
		expect(await search.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
		expect(await search.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
	} finally {
		await page.close();
	}
});

test("keeps the property search boundary and focus visible in forced colors", async () => {
	const page = await browser.newPage({ forcedColors: "active" });
	try {
		await openExploration(page);
		const search = page.getByRole("textbox", { name: "Search properties" });
		const outline = () => search.evaluate((el) => {
			const style = getComputedStyle(el);
			return [style.outlineStyle, style.outlineWidth];
		});
		expect(await outline()).toEqual(["solid", "1px"]);
		await page.keyboard.press("Tab");
		expect(await search.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
		expect(await outline()).toEqual(["solid", "2px"]);
	} finally {
		await page.close();
	}
});

test("keeps the Home search hint readable on its field background", async () => {
	const page = await browser.newPage({ forcedColors: "none" });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const search = page.getByRole("textbox", { name: "Search objects" });
		const contrast = await search.evaluate((el) => {
			const luminance = (color: string) => (color.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, channel, i) => {
				const value = Number(channel) / 255;
				return sum + [0.2126, 0.7152, 0.0722][i] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
			}, 0);
			const foreground = luminance(getComputedStyle(el, "::placeholder").color);
			const background = luminance(getComputedStyle(el).backgroundColor);
			return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
		});
		expect(contrast).toBeGreaterThanOrEqual(4.5);
	} finally {
		await page.close();
	}
});

test("shows keyboard focus on Home search in both color modes", async () => {
	const page = await browser.newPage();
	try {
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const search = page.getByRole("textbox", { name: "Search objects" });
		await page.getByRole("button", { name: "Search scope" }).focus();
		await page.keyboard.press("Tab");
		expect(await search.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
		for (const forcedColors of ["none", "active"] as const) {
			await page.emulateMedia({ forcedColors });
			expect(await search.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
		}
	} finally {
		await page.close();
	}
});

test("contains long link labels and saved exploration menu text", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await openExploration(page);
		await page.getByRole("button", { name: "Clear all" }).click();
		for (const selector of [".gx-property-types > summary", ".gx-property-filters > summary"]) {
			const disclosure = page.locator(selector);
			if (await disclosure.count()) await disclosure.click();
		}
		const typeLabel = page.locator(".gx-type-row").getByText(name, { exact: true });
		expect(await typeLabel.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		expect(await typeLabel.getAttribute("title")).toBe(name);
		const property = page.locator(".gx-xp-numeric .gx-xp-prop").first();
		await property.waitFor();
		expect(await property.getAttribute("title")).toBe(name);
		const bucketLabel = page.locator(".gx-xp-numeric .gx-hist-label").first();
		expect(await bucketLabel.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		expect(await bucketLabel.getAttribute("title")).toBe(await bucketLabel.innerText());
		expect(await property.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).overflowX === "hidden" && el.getBoundingClientRect().right <= (el.parentElement?.getBoundingClientRect().right ?? 0))).toBe(true);
		const facetLabel = page.locator(".gx-facet .gx-hist-label").getByText(`${name} North`, { exact: true });
		expect(await facetLabel.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		expect(await facetLabel.getAttribute("title")).toBe(`${name} North`);
		const north = facetLabel.locator("xpath=ancestor::button[1]");
		const northBox = await north.boundingBox();
		if (!northBox) throw new Error("Missing first facet value");
		await page.getByRole("button", { name: "Sort by Title" }).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Sort ascending", exact: true }).waitFor();
		await page.mouse.click(northBox.x + 8, northBox.y + 10, { button: "right" });
		await page.waitForFunction(() => document.querySelectorAll(".gx-explorer-facet-menu").length === 0);
		expect(new URL(page.url()).searchParams.has("path")).toBe(false);
		const south = page.locator(".gx-facet .gx-hist-row").filter({ hasText: `${name} South` });
		const southBox = await south.boundingBox();
		if (!southBox) throw new Error("Missing second facet value");
		await north.click({ button: "right", position: { x: 120, y: 10 } });
		const keepValue = page.getByRole("menuitem", { name: "Keep only this value", exact: true });
		const oldFacetAction = await keepValue.elementHandle();
		await page.mouse.click(southBox.x + 8, southBox.y + 10, { button: "right" });
		await oldFacetAction.waitForElementState("hidden", { timeout: 4000 });
		await keepValue.click({ timeout: 4000 });
		await page.waitForFunction(() => new URLSearchParams(location.search).get("path")?.includes("South"), { timeout: 4000 });
		await page.getByRole("button", { name: "Clear all" }).click();
		await page.getByRole("tab", { name: "Charts" }).click();
		const chartLabel = page.locator(".gx-chart-card .gx-hist-label").getByText(`${name} South`, { exact: true });
		expect(await chartLabel.getAttribute("title")).toBe(`${name} South`);
		const chartNorth = page.locator(".gx-chart-card .gx-hist-row").filter({ hasText: `${name} North` });
		const chartSouth = page.locator(".gx-chart-card .gx-hist-row").filter({ hasText: `${name} South` });
		const chartSouthBox = await chartSouth.boundingBox();
		if (!chartSouthBox) throw new Error("Missing second chart value");
		await chartNorth.click({ button: "right", position: { x: 20, y: 10 } });
		const oldChartAction = await keepValue.elementHandle();
		await page.mouse.click(chartSouthBox.x + chartSouthBox.width - 8, chartSouthBox.y + 10, { button: "right" });
		await oldChartAction.waitForElementState("hidden", { timeout: 4000 });
		await keepValue.click({ timeout: 4000 });
		await page.waitForFunction(() => new URLSearchParams(location.search).get("path")?.includes("South"), { timeout: 4000 });
		await page.getByRole("button", { name: "Clear all" }).click();
		const rangeButton = page.locator(".gx-xp-slot").getByRole("button", { name: `Filter ${name} by range` }).first();
		await rangeButton.locator("xpath=ancestor::section[1]").hover();
		const chartTargets = await page.locator(".gx-xp-chart-tools button").evaluateAll((nodes) => nodes.map((el) => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })));
		expect(chartTargets.every(({ width, height }) => width >= 24 && height >= 24)).toBe(true);
		const rangeCenterTarget = await rangeButton.evaluate((el) => {
			const box = el.getBoundingClientRect();
			return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("button")?.getAttribute("aria-label");
		});
		expect(rangeCenterTarget).toBe(`Filter ${name} by range`);
		const link = page.locator(".gx-xp-link").first();
		await link.waitFor();
		const size = await link.evaluate((el) => {
			const text = el.querySelector(".gx-xp-link-text");
			const arrow = el.lastElementChild;
			if (!text || !arrow) throw new Error("Missing link label or pivot arrow");
			return { client: el.clientWidth, scroll: el.scrollWidth, right: el.getBoundingClientRect().right, arrowRight: arrow.getBoundingClientRect().right, overflow: getComputedStyle(text).textOverflow };
		});
		expect(size.scroll).toBeLessThanOrEqual(size.client);
		expect(size.arrowRight).toBeLessThanOrEqual(size.right);
		expect(size.overflow).toBe("ellipsis");
		expect(await link.innerText()).toContain(name);
		expect(await link.getAttribute("title")).toBe(name);
		await link.click();
		await page.waitForFunction(() => new URLSearchParams(location.search).get("path")?.includes('"link":"related"'));
		await page.route("**/gotham/api/v1/explorations", (route) => route.fulfill({ json: { data: [{ id: "saved", title: "LongExplorationName".repeat(30), objectType: name }] } }));
		await page.getByRole("button", { name: "Explorations", exact: true }).click();
		const menu = page.locator(".gx-xp-open-list");
		await menu.getByRole("menuitem").first().waitFor();
		const bounds = await menu.boundingBox();
		if (!bounds) throw new Error("Missing exploration menu");
		expect(bounds.x).toBeGreaterThanOrEqual(0);
		expect(bounds.x + bounds.width).toBeLessThanOrEqual(1161);
		const menuText = menu.locator(".bp6-menu-item > .bp6-fill").first();
		expect(await menuText.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		const menuLabel = menu.locator(".bp6-menu-item-label").first();
		expect(await menuLabel.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		expect(await menuLabel.locator("span[title]").getAttribute("title")).toBe(name);
		await page.setViewportSize({ width: 480, height: 653 });
		await page.getByRole("button", { name: "Explorations", exact: true }).click();
		await menu.waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Explorations", exact: true }).click();
		await menu.getByRole("menuitem").first().waitFor();
		const narrow = await menu.boundingBox();
		if (!narrow) throw new Error("Missing narrow exploration menu");
		expect(narrow.x).toBeGreaterThanOrEqual(0);
		expect(narrow.x + narrow.width).toBeLessThanOrEqual(480);
		await menu.getByRole("menuitem").first().click();
		await page.waitForURL("**/workspace/objectExplorer?exploration=saved");
	} finally {
		await page.close();
	}
});

test("Home and preview type badges preserve icon contrast on light ontology colors", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.route("**/objectTypes?*", (route) => route.fulfill({ json: { data: ["#BDADFF", "#72CA9B", "#10161A"].map((color, index) => ({ ...types[0], apiName: `type${index}`, displayName: `Type ${index}`, icon: { name: "cube", color } })) } }));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		await page.locator(".gx-oe-card").first().waitFor();
		const contrast = async (selector: string) => page.locator(selector).evaluateAll((badges) => badges.map((badge) => {
			const luminance = (value: string) => {
				const rgb = (value.match(/[\d.]+/g) ?? []).slice(0, 3).map((channel) => Number(channel) / 255).map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
				return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
			};
			const a = luminance(getComputedStyle(badge).backgroundColor);
			const b = luminance(getComputedStyle(badge.querySelector("svg") as SVGElement).fill);
			return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
		}));
		await page.getByRole("button", { name: "Preview object type" }).first().click();
		await page.locator(".gx-oe-pv").waitFor();
		for (const forcedColors of ["none", "active"] as const) {
			await page.emulateMedia({ forcedColors });
			const cards = await contrast(".gx-oe-card .gx-oe-icon");
			const preview = await contrast(".gx-oe-pv-head .gx-oe-icon");
			expect(cards).toHaveLength(3);
			expect(preview).toHaveLength(1);
			for (const ratio of [...cards, ...preview]) expect(ratio).toBeGreaterThanOrEqual(3);
		}
	} finally { await page.close(); }
}, 60_000);

test("Home card and action transitions respect reduced motion", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const card = page.locator(".gx-oe-card").first();
		await card.waitFor();
		const durations = () => card.evaluate((node) => [node, ...node.querySelectorAll(".gx-oe-star, .gx-oe-preview")].map((element) => getComputedStyle(element).transitionDuration));
		await page.emulateMedia({ reducedMotion: "no-preference" });
		expect(await durations()).toEqual(["0.15s", "0.15s", "0.15s"]);
		await page.emulateMedia({ reducedMotion: "reduce" });
		expect(await durations()).toEqual(["0s", "0s", "0s"]);
		await card.locator(".gx-oe-card-main").focus();
		expect(await card.locator(".gx-oe-star").evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
		expect(await card.locator(".gx-oe-preview").evaluate((node) => getComputedStyle(node).opacity)).toBe("1");
	} finally { await page.close(); }
}, 60_000);

test("abbreviated Home card counts disclose the exact object count", async () => {
	const page = await browser.newPage({ locale: "en-US", viewport: { width: 1161, height: 653 } });
	try {
		await page.route((url) => url.pathname.endsWith("/objects/people"), (route) => route.fulfill({ json: { data: [{ __apiName: "people", __primaryKey: "one", name: "Example" }], totalCount: "1999" } }));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const badge = page.locator(".gx-oe-card .gx-oe-count").filter({ hasText: /^2\.00k$/ }).first();
		await badge.waitFor();
		expect(await badge.textContent()).toBe("2.00k");
		expect(await badge.getAttribute("title")).toBe("1,999 objects");
	} finally { await page.close(); }
}, 60_000);

const routeLongHomeTypes = (page: Page) => page.route("**/objectTypes?*", (route) => route.fulfill({ json: { data: [{ ...types[0], displayName: name, description: name, properties: { name: { displayName: name, dataType: { type: "string" } } } }, types[1]] } }));

test("contains long Home cards, descriptions and type preview labels", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await routeLongHomeTypes(page);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=Example`);
		const description = page.locator(".gx-oe-desc").first();
		await description.waitFor();
		expect(await description.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const card = page.locator(".gx-oe-card").first();
		await card.waitFor();
		expect(await card.locator(".gx-oe-ellipsis").getAttribute("title")).toBe(name);
		expect(await card.locator(".gx-oe-card-desc").getAttribute("title")).toBe(name);
		await page.getByRole("button", { name: "Preview object type" }).first().click();
		const preview = page.locator(".gx-oe-pv");
		await preview.waitFor();
		expect(await preview.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await preview.locator(".gx-oe-pv-row > span[title]").evaluateAll((nodes) => nodes.map((node) => [node.getAttribute("title"), node.textContent]))).toEqual([
			[name, name],
			[name, name],
			[name, name],
		]);
		await preview.getByRole("button", { name: "Start exploration" }).click();
		await page.waitForURL("**/workspace/objectExplorer?type=people");
	} finally {
		await page.close();
	}
});

test("contains long Home type suggestions at desktop and narrow widths", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await routeLongHomeTypes(page);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const input = page.locator(".gx-oe-input input");
		await input.fill("Related");
		await page.locator(".gx-oe-suggest-row").last().waitFor();
		expect(await page.locator(".gx-oe-suggest-row").evaluateAll((nodes) => nodes.map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0, 0, 0, 0]);
		expect(await page.locator(".gx-oe-suggest-row").nth(1).locator("span[title]").getAttribute("title")).toBe(name);
		await page.locator(".gx-oe-suggest-row").nth(1).click();
		await page.waitForURL("**/workspace/objectExplorer?type=people");
		await page.setViewportSize({ width: 320, height: 700 });
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer`);
		const narrowSearch = page.locator(".gx-oe-input input");
		expect(await narrowSearch.getAttribute("title")).toBe("Search object types and properties...");
		await narrowSearch.fill("Related");
		await page.locator(".gx-oe-suggest-row").last().waitFor();
		expect(await page.locator(".gx-oe-suggest-row").evaluateAll((nodes) => nodes.map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0, 0, 0, 0]);
		await page.locator(".gx-oe-input input").press("ArrowDown");
		await page.locator(".gx-oe-input input").press("Enter");
		await page.waitForURL("**/workspace/objectExplorer?type=people");
	} finally {
		await page.close();
	}
});

test("contains long Home search results and exploration titles", async () => {
	const page = await browser.newPage({ viewport: { width: 1161, height: 653 } });
	try {
		await routeLongHomeTypes(page);
		const missing = "unmatchedquery".repeat(20);
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=${missing}`);
		const emptyHeading = page.locator(".gx-oe-empty .bp6-heading").first();
		await emptyHeading.waitFor();
		expect(await emptyHeading.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		await page.route("**/objects/*?*", (route) => route.fulfill({ json: { data: [{ __apiName: "people", __primaryKey: "one", name: `Example ${name}`, organization: "one" }], totalCount: "1" } }));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?q=Example`);
		const hitTitle = page.locator(".gx-oe-hit-title").first();
		await hitTitle.waitFor();
		expect(await hitTitle.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		expect(await hitTitle.getAttribute("title")).toBe(`Example ${name}`);
		const groupHead = page.locator(".gx-oe-hitgroup .gx-oe-group-head").first();
		await groupHead.waitFor();
		expect(await groupHead.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		await groupHead.getByRole("button", { name: /Explore all/ }).click();
		await page.waitForURL("**/workspace/objectExplorer?type=people");
		const source = page.locator(".gx-xp-source");
		await source.waitFor();
		expect(await source.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await source.locator("span[title]").getAttribute("title")).toBe(`Source: all ${name}`);
		await page.route("**/gotham/api/v1/explorations/long", (route) => route.fulfill({ json: { id: "long", title: name, objectType: "people", path: [] } }));
		await page.goto(`http://localhost:${server.port}/workspace/objectExplorer?exploration=long`);
		const fileTitle = page.locator(".gx-xp-title");
		await fileTitle.getByText(name, { exact: true }).waitFor();
		expect(await fileTitle.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		expect(await fileTitle.getByRole("button").getAttribute("title")).toBe(name);
		await fileTitle.getByRole("button").click();
		await page.waitForURL("**/workspace/objectExplorer?type=people");
	} finally {
		await page.close();
	}
});
