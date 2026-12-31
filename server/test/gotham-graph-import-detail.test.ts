import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { loadGraphDetailFonts } from "./graph-detail-fonts";

const root = new URL("../../", import.meta.url);

test("keeps long object and type labels inside the import result row", async () => {
	const bundle = await Bun.build({
		entrypoints: [new URL("web/gotham/main.tsx", root).pathname],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const styles = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const title = "WatershedMonitoringSite".repeat(16);
	const propertyName = "WatershedMonitoringStationIdentifier".repeat(4);
	const type = { apiName: "Site", displayName: "EnvironmentalMonitoringStation".repeat(16), primaryKey: "id", properties: { identifier: { displayName: propertyName, dataType: { type: "string" } } } };
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 400, height: 500 } });
		let release: (() => void) | undefined;
		const pending = new Promise<void>((resolve) => { release = resolve; });
		await page.route("http://localhost:8905/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
			if (path.endsWith("/objects/Site")) {
				await pending;
				return route.fulfill({ json: { data: [{ __apiName: "Site", __primaryKey: "1", __title: title, identifier: "Site 1" }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8905/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${styles}` });
		await page.addScriptTag({ content: js });
		await loadGraphDetailFonts(page);
		expect(await page.locator(".gg-find .bp6-input-group > .bp6-icon").evaluate((el) => ({ color: getComputedStyle(el).color, size: el.getBoundingClientRect().width }))).toEqual({ color: "rgb(143, 153, 168)", size: 12 });
		await page.getByRole("textbox", { name: "Find objects to add" }).fill("Watershed");
		const loading = page.locator(".gg-import output");
		await loading.waitFor();
		expect(await loading.evaluate((el) => {
			const spinner = el.querySelector(".bp6-spinner")?.getBoundingClientRect();
			const bounds = el.getBoundingClientRect();
			return { spinnerWidth: spinner?.width, spinnerHeight: spinner?.height, inline: !!spinner && bounds.height < 25 && bounds.width > spinner.width };
		})).toEqual({ spinnerWidth: 14, spinnerHeight: 14, inline: true });
		release?.();
		const results = page.getByRole("group", { name: "Select objects to import" });
		const row = results.getByRole("button", { name: `${title} ${type.displayName}`, exact: true });
		await row.waitFor();
		expect(await row.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(48);
		expect(await results.evaluate((el) => ({
			overflow: el.scrollWidth - el.clientWidth,
			insidePicker: el.getBoundingClientRect().right <= (el.closest(".gg-import")?.getBoundingClientRect().right ?? 0),
		}))).toEqual({ overflow: 0, insidePicker: true });
		for (const label of [title, type.displayName]) {
			const text = row.getByText(label, { exact: true });
			expect(await text.getAttribute("title")).toBe(label);
			expect(await text.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis")).toBe(true);
		}
		await page.getByRole("textbox", { name: "Find objects to add" }).press("ArrowDown");
		for (const forcedColors of ["none", "active"] as const) {
			await page.emulateMedia({ forcedColors });
			expect(await row.evaluate((el) => {
				const style = getComputedStyle(el);
				return {
					focused: el === document.activeElement,
					inset: Number.parseFloat(style.outlineOffset) < 0,
					visible: style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0,
				};
			})).toEqual({ focused: true, inset: true, visible: true });
		}
		await page.emulateMedia({ forcedColors: "none" });
		await row.click();
		expect(await row.getAttribute("aria-pressed")).toBe("true");
		const property = page.locator(".gg-import-preview dt").getByText(propertyName, { exact: true });
		expect(await property.evaluate((el) => ({
			contained: el.scrollWidth <= el.clientWidth,
			wraps: getComputedStyle(el).overflowWrap === "anywhere" && getComputedStyle(el).whiteSpace === "normal",
		}))).toEqual({ contained: true, wraps: true });
		expect(await property.evaluate((el) => el.getBoundingClientRect().width)).toBe(120);
		for (const width of [320, 200]) {
			await page.setViewportSize({ width, height: 500 });
			expect(await page.locator(".gg-import-preview dd").evaluate((el) => ({
				inside: el.getBoundingClientRect().right <= (el.closest(".gg-import-preview")?.getBoundingClientRect().right ?? 0),
				readable: el.getBoundingClientRect().width > 40,
			}))).toEqual({ inside: true, readable: true });
		}
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="Site:1"]').waitFor({ state: "attached" });
		expect(await page.locator('[data-node="Site:1"]').count()).toBe(1);
	} finally {
		await browser.close();
	}
});
