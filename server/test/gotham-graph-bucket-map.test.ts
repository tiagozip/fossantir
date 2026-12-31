import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a histogram bucket sends its objects to the map", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.startsWith("/workspace/")) return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/Port/2")) return route.fulfill({ json: { __apiName: "Port", __primaryKey: "2", __title: "Harbor" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "Port", pk: "2" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Port:2"]').waitFor();
		await page.waitForFunction(() => localStorage.getItem("gotham.workspace") === null);
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		await page.getByText("Add current selection to map", { exact: true }).click();
		await page.waitForURL("**/workspace/gaia**");
		expect(JSON.parse((await page.evaluate(() => localStorage.getItem("gotham.workspace"))) ?? "[]")).toEqual([{ type: "City", pk: "1" }]);
	} finally {
		await browser.close();
	}
});
