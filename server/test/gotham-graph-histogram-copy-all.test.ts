import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("histogram copies all visible objects and clears the selection from its toolbar", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/Port/2")) return route.fulfill({ json: { __apiName: "Port", __primaryKey: "2", __title: "Harbor" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => {
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "Port", pk: "2" }]));
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { localStorage.setItem("copied", text); } } });
		});
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Port:2"]').waitFor();
		const clear = page.getByRole("button", { name: "Clear selection", exact: true });
		expect(await clear.isDisabled()).toBe(true);
		await page.locator(".gg-row").filter({ hasText: "City" }).click({ button: "right" });
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(1);
		await page.getByText("Copy all visible", { exact: true }).click();
		await page.waitForFunction(() => localStorage.getItem("copied") !== null);
		expect((await page.evaluate(() => localStorage.getItem("copied")))?.split("\n").sort()).toEqual(["City\tBoston", "Port\tHarbor"]);
		expect(await clear.isDisabled()).toBe(false);
		await clear.click();
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(0);
	} finally {
		await browser.close();
	}
});
