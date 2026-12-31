import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { loadGraphDetailFonts } from "./graph-detail-fonts";

const root = new URL("../../", import.meta.url);

test("histogram exposes selected and collapsed states", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	expect(bundle.success).toBe(true);
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing app bundle");
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 900, height: 650 } });
		const longType = "LongObjectType".repeat(25);
		const longProperty = "Country property with a long display name";
		const longValue = "Canada value with a long display name";
		const longTitle = "Ada with a long graph selection title ".repeat(10);
		const longDate = "Recorded date for a particularly long timeline property name";
		const person = { __apiName: "Person", __primaryKey: "1", __title: longTitle, country: longValue, category: "A", recorded: "2024-03-01" };
		const objects = Array.from({ length: 6 }, (_, index) => ({ ...person, __primaryKey: String(index + 1), __title: index === 0 ? longTitle : `Person ${index + 1}`, category: `Category ${index + 1}`, recorded: index === 0 ? "1953-03-01" : "2023-03-01" }));
		await page.route("http://localhost:8905/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const object = objects.find((item) => path.endsWith(`/objects/Person/${item.__primaryKey}`));
			if (object) return route.fulfill({ json: object });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "Person", displayName: longType, primaryKey: "id", properties: { country: { displayName: longProperty, dataType: { type: "string" } }, category: { displayName: "Category", dataType: { type: "string" } }, recorded: { displayName: longDate, dataType: { type: "date" } } } }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8905/workspace/graph");
		await page.evaluate((refs) => localStorage.setItem("gotham.workspace", JSON.stringify(refs)), objects.map((item) => ({ type: "Person", pk: item.__primaryKey })));
		await page.addStyleTag({ content: styles.join("\n") });
		const loadedFonts = await loadGraphDetailFonts(page);
		expect(loadedFonts.every((faces) => faces.length === 1 && faces[0].status === "loaded")).toBe(true);
		await page.addScriptTag({ content: js });
		const panel = page.locator("aside.gg-panel");
		const header = panel.locator(".gg-panel-head");
		expect(await header.evaluate((el) => {
			const { fontSize, fontWeight, paddingLeft } = getComputedStyle(el);
			return { fontSize, fontWeight, paddingLeft, height: el.getBoundingClientRect().height };
		})).toEqual({ fontSize: "12px", fontWeight: "400", paddingLeft: "6px", height: 24 });
		const close = header.getByRole("button", { name: "Close helper" });
		expect((await close.boundingBox())?.width).toBeGreaterThanOrEqual(24);
		expect((await close.locator("svg").boundingBox())?.width).toBe(12);
		const objectBucket = panel.getByRole("button", { name: "Objects 1" });
		expect(await objectBucket.getAttribute("aria-expanded")).toBe("true");
		await objectBucket.click();
		expect(await objectBucket.getAttribute("aria-expanded")).toBe("false");
		await objectBucket.click();
		const personRow = panel.getByRole("button", { name: `${longType} 6` });
		expect(await personRow.locator(".gg-row-label").getAttribute("title")).toBe(longType);
		expect(await personRow.getAttribute("aria-pressed")).toBe("false");
		await personRow.click();
		expect(await personRow.getAttribute("aria-pressed")).toBe("true");
		await panel.getByRole("button", { name: "Category 1 1/1", exact: true }).click();
		const partialType = panel.getByRole("button", { name: `${longType} 1/6` });
		expect(await partialType.getAttribute("aria-pressed")).toBe("false");
		expect(await partialType.locator(".gg-bar-picked").evaluate((el) => el.getBoundingClientRect().width / (el.parentElement?.getBoundingClientRect().width ?? 1))).toBeCloseTo(1 / 6, 2);
		expect(await partialType.locator(".gg-bar > span").first().evaluate((el) => el.getBoundingClientRect().width / (el.parentElement?.getBoundingClientRect().width ?? 1))).toBeCloseTo(1, 2);
		expect(await partialType.locator(".gg-bar-picked").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(138, 187, 255)");
		const partialProperty = panel.getByRole("button", { name: `${longValue} 1/6` });
		expect(await partialProperty.locator(".gg-bar-picked").evaluate((el) => el.getBoundingClientRect().width / (el.parentElement?.getBoundingClientRect().width ?? 1))).toBeCloseTo(1 / 6, 2);
		const zeroCategory = panel.getByRole("button", { name: "Category 2 0/1", exact: true });
		expect(await zeroCategory.locator(".gg-bar-picked").count()).toBe(0);
		expect(await zeroCategory.locator(".gg-bar > span").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(47, 111, 217)");
		await page.locator(".gg-strip").getByRole("button", { name: "Selection", exact: true }).click();
		const selectionTitle = panel.locator(".gg-sel-title");
		expect(await selectionTitle.getAttribute("title")).toBe(longTitle);
		expect(await selectionTitle.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		await page.locator(".gg-strip").getByRole("button", { name: "Histogram", exact: true }).click();
		for (const name of ["Expand all", "Collapse all", "Drill down into selection"]) {
			expect(await panel.getByRole("button", { name, exact: true }).locator("svg").evaluate((el) => {
				const bounds = el.getBoundingClientRect();
				return { width: bounds.width, height: bounds.height };
			})).toEqual({ width: 12, height: 12 });
		}
		const country = panel.getByRole("button", { name: `${longProperty} 1` });
		expect(await country.getAttribute("aria-expanded")).toBe("true");
		expect(await country.locator(".gg-bucket-label").getAttribute("title")).toBe(longProperty);
		expect(await panel.getByRole("button", { name: `${longValue} 1/6` }).locator(".gg-row-label").getAttribute("title")).toBe(longValue);
		const more = panel.getByRole("button", { name: "Show more…" });
		expect(await more.getAttribute("aria-expanded")).toBe("false");
		expect(await more.evaluate((el) => {
			const style = getComputedStyle(el);
			return { size: style.fontSize, weight: style.fontWeight, height: el.getBoundingClientRect().height };
		})).toEqual({ size: "10px", weight: "600", height: 20 });
		await more.click();
		expect(await panel.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		const countAxis = page.getByLabel("Timeline count axis");
		expect(await countAxis.locator(".gg-count-grid > span").allTextContents()).toEqual(["0", "2", "4", "6"]);
		expect(await countAxis.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
		expect(await countAxis.evaluate((el) => getComputedStyle(el, "::before").width)).toBe("2px");
		expect(await countAxis.locator(".gg-count-grid > span").first().evaluate((el) => {
			const { top, color, backgroundColor } = getComputedStyle(el);
			return { top, color, backgroundColor };
		})).toEqual({ top: "-8px", color: "rgb(138, 144, 155)", backgroundColor: "rgb(38, 42, 49)" });
		expect(await countAxis.locator(".gg-count-grid").first().evaluate((el) => getComputedStyle(el).height)).toBe("2px");
		const legendLabel = page.locator(".gg-legend-label", { hasText: longDate });
		expect(await legendLabel.count()).toBe(1);
		expect(await legendLabel.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
		expect(await legendLabel.getAttribute("title")).toBe(longDate);
		const ticks = page.locator(".gg-tick:not(:empty)");
		await ticks.filter({ hasText: /^1960$/ }).waitFor();
		const wideTickCount = await ticks.count();
		await page.setViewportSize({ width: 520, height: 650 });
		await ticks.filter({ hasText: /^1960$/ }).waitFor({ state: "detached" });
		expect(await ticks.count()).toBeLessThan(wideTickCount);
		expect(await page.locator(".gg-col").count()).toBe(71);
		await page.setViewportSize({ width: 900, height: 650 });
		await page.getByRole("button", { name: "Close", exact: true }).click();
		for (const [name, icon] of [["Zoom in", "zoom-in"], ["Zoom out", "zoom-out"]]) {
			const glyph = page.getByRole("button", { name, exact: true }).locator(`svg[data-icon="${icon}"]`);
			expect(await glyph.evaluate((el) => {
				const { width, height } = el.getBoundingClientRect();
				return { width, height, fill: getComputedStyle(el).fill };
			})).toEqual({ width: 12, height: 12, fill: "rgb(171, 179, 191)" });
		}
		await page.locator(".gg-strip").getByRole("button", { name: "Layers", exact: true }).click();
		const layerLabel = panel.locator(".gg-switch-label");
		expect(await layerLabel.getAttribute("title")).toBe(longType);
		expect(await layerLabel.evaluate((el) => {
			const count = el.nextElementSibling?.getBoundingClientRect();
			const row = el.parentElement?.getBoundingClientRect();
			return { truncated: el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis", countContained: !!count && !!row && count.right <= row.right };
		})).toEqual({ truncated: true, countContained: true });
	} finally {
		await browser.close();
	}
});
