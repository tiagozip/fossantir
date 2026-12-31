import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("the finder shows searching while results load, then no matches, without trapping focus", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const type = { apiName: "City", displayName: "City", primaryKey: "id", properties: {} };
		let release: () => void = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const queries: string[] = [];
		await page.route("http://localhost:8907/**", async (route) => {
			const url = new URL(route.request().url());
			if (url.pathname === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (url.pathname.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
			if (url.pathname.endsWith("/objects/City")) {
				queries.push(url.search);
				await held;
				return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", __title: "Boston" }] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${css}\n${own}` });
		await page.addScriptTag({ content: js });
		const input = page.getByPlaceholder("Find artifacts, objects and links…");
		await input.fill("Zz");
		const results = page.getByRole("region", { name: "Object search results" }).or(page.locator("section.gg-import"));
		await page.locator(".gg-import-loading").waitFor();
		expect(await page.locator(".gg-import-loading").innerText()).toContain("Searching");
		expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
		release();
		await page.getByText("No matching objects.", { exact: true }).waitFor();
		expect(await page.locator(".gg-import-loading").count()).toBe(0);
		expect(queries.length).toBeGreaterThan(0);
		expect(await input.evaluate((element) => element === document.activeElement)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await page.evaluate(() => !!document.activeElement?.closest(".bp6-portal"))).toBe(false);
		await input.fill("Bo");
		await page.getByText("Boston").first().waitFor();
		expect(await results.count()).toBeGreaterThan(0);
	} finally {
		await browser.close();
	}
});
