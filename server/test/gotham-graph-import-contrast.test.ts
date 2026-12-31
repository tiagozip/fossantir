import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("shows staged result selection in forced colors without hiding keyboard focus", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const styles = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 }, forcedColors: "active" });
		await page.route("http://localhost:8905/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", __title: "Boston" }, { __apiName: "City", __primaryKey: "2", __title: "Boulder" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8905/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${styles}` });
		await page.addScriptTag({ content: js });
		const input = page.getByRole("textbox", { name: "Find objects to add" });
		await input.fill("Bo");
		const rows = page.locator(".gg-import-results button");
		await rows.first().waitFor();
		await input.press("ArrowDown");
		const selected = rows.first();
		await selected.press("Space");
		expect(await selected.getAttribute("aria-pressed")).toBe("true");
		expect(await selected.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle === "dashed")).toBe(true);
		await input.focus();
		expect(await selected.evaluate((el) => {
			const s = getComputedStyle(el);
			return s.outlineStyle !== "none" && Number.parseFloat(s.outlineWidth) >= 1 && Number.parseFloat(s.outlineOffset) < 0;
		})).toBe(true);
		expect(await rows.nth(1).getAttribute("aria-pressed")).toBe("false");
		expect(await rows.nth(1).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
		await rows.nth(1).click();
		expect(await rows.first().getAttribute("aria-pressed")).toBe("false");
		expect(await rows.nth(1).getAttribute("aria-pressed")).toBe("true");
		expect(await rows.nth(1).evaluate((el) => {
			const style = getComputedStyle(el);
			return {
				focused: el === document.activeElement,
				pointerMode: document.documentElement.classList.contains("bp6-focus-disabled"),
				selectedBorder: style.borderTopStyle === "solid" && Number.parseFloat(style.borderTopWidth) >= 1,
			};
		})).toEqual({ focused: true, pointerMode: true, selectedBorder: true });
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="City:2"]').waitFor({ state: "attached" });
		expect(await page.locator('[data-node="City:1"]').count()).toBe(0);
	} finally {
		await browser.close();
	}
});
