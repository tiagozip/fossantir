import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("applied filters show as chips on the canvas and each one removes itself", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/City/2")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "2", __title: "Denver" } });
			if (path.endsWith("/objects/Country/3")) return route.fulfill({ json: { __apiName: "Country", __primaryKey: "3", __title: "Canada" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }, { apiName: "Country", displayName: "Country", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "2" }, { type: "Country", pk: "3" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Country:3"]').waitFor();
		const chips = page.getByLabel("Applied filters");
		expect(await chips.count()).toBe(0);
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Filter to", { exact: true }).click();
		await chips.waitFor();
		expect(await chips.getByText("Selection: 2 objects").count()).toBe(1);
		expect(await chips.evaluate((el) => ({ display: getComputedStyle(el).display, maxHeight: getComputedStyle(el).maxHeight, overflowY: getComputedStyle(el).overflowY }))).toEqual({ display: "flex", maxHeight: "56px", overflowY: "auto" });
		expect(await page.locator("[data-node]").count()).toBe(2);
		await chips.locator(".bp6-tag-remove").click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
		expect(await chips.count()).toBe(0);
		const layers = page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers" });
		await layers.click();
		await page.getByRole("checkbox", { name: /Country/ }).click({ force: true });
		await chips.waitFor();
		expect(await chips.getByText("Hidden: Country").count()).toBe(1);
		expect(await page.locator("[data-node]").count()).toBe(2);
		await chips.getByRole("button", { name: "Clear filters" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
		expect(await chips.count()).toBe(0);
		if (await page.getByRole("checkbox", { name: /City/ }).count() === 0) await layers.click();
		for (const name of [/^City/, /^Country/]) await page.getByRole("checkbox", { name }).click({ force: true });
		await page.getByText("No objects are visible", { exact: true }).waitFor();
		expect(await chips.count()).toBe(0);
		expect(await page.getByRole("button", { name: "Clear filters" }).count()).toBe(1);
		await page.getByRole("button", { name: "Clear filters" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
	} finally {
		await browser.close();
	}
});
