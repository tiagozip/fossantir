import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("filter to keeps only the bucket's objects on the canvas and filter out hides them", async () => {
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
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Filter to", { exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 2);
		expect(await page.locator("[data-node]").evaluateAll((all) => all.map((node) => node.getAttribute("data-node")).sort())).toEqual(["City:1", "City:2"]);
		const layers = page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers" });
		const histogram = page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Histogram" });
		await layers.click();
		await page.getByRole("button", { name: "Clear selection filter" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
		await histogram.click();
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Filter out", { exact: true }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 1);
		expect(await page.locator("[data-node]").getAttribute("data-node")).toBe("Country:3");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(0);
		await layers.click();
		await page.getByRole("button", { name: "Clear selection filter" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 3);
	} finally {
		await browser.close();
	}
});
