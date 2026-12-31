import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("empty graph offers the source-backed add-object prompt", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const type = { apiName: "City", displayName: "City", primaryKey: "id", properties: {} };
		const object = { __apiName: "City", __primaryKey: "boston", __title: "Boston" };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [object] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByText("This graph is empty, add objects to get started.", { exact: true }).waitFor();
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("Bo");
		await page.locator(".gg-import-results button").click();
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.getByRole("button", { name: "Import", exact: true }).click();
		expect(await page.locator('[data-node="City:boston"]').count()).toBe(1);
		expect(await page.locator('[data-node="City:boston"]').getAttribute("aria-pressed")).toBe("true");
		expect(await page.getByText("This graph is empty, add objects to get started.", { exact: true }).count()).toBe(0);
		expect(await page.locator(".gg-import-results:visible").count()).toBe(0);
		expect(await page.getByPlaceholder("Find artifacts, objects and links…").inputValue()).toBe("");
	} finally {
		await browser.close();
	}
});
