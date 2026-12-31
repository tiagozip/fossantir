import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("remove current selection and drill down narrows the histogram to the complement, and clear all histogram selections resets the selection", async () => {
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
		await page.getByText("Remove current selection and drill down", { exact: true }).click();
		await page.getByRole("button", { name: "Reset histogram" }).waitFor();
		expect(await page.locator(".gg-row").filter({ hasText: "Country" }).locator(".gg-row-count").textContent()).toBe("1");
		expect(await page.locator(".gg-row").filter({ hasText: "City" }).count()).toBe(0);
		expect(await page.locator("[data-node]").count()).toBe(3);
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(0);
		await page.getByRole("button", { name: "Reset histogram" }).click();
		await page.locator(".gg-row").filter({ hasText: "City" }).click();
		await page.locator(".gg-row").filter({ hasText: "Country" }).click({ modifiers: ["Control"] });
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(3);
		await page.locator(".gg-row").filter({ hasText: "Country" }).click({ button: "right" });
		await page.getByText("Clear all histogram selections", { exact: true }).click();
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(0);
		expect(await page.locator(".gg-row.gg-row-on").count()).toBe(0);
	} finally {
		await browser.close();
	}
});
