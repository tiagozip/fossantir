import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("histogram copy reports a denied clipboard, then copies the selected object on retry", async () => {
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
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => {
			localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }]));
			Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
		});
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		const row = page.locator(".gg-row").filter({ hasText: "City" });
		await row.click({ button: "right" });
		await page.getByText("Copy selected", { exact: true }).click();
		await page.getByRole("button", { name: "History" }).click();
		await page.getByText("Could not copy the histogram selection", { exact: true }).waitFor();
		expect(await page.getByText("Copied the histogram selection", { exact: true }).count()).toBe(0);
		await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { localStorage.setItem("copied", text); } } }));
		await page.getByRole("button", { name: "Histogram" }).click();
		await row.click({ button: "right" });
		await page.getByText("Copy selected", { exact: true }).click();
		await page.getByRole("button", { name: "History" }).click();
		await page.getByText("Copied the histogram selection", { exact: true }).waitFor();
		expect(await page.evaluate(() => localStorage.getItem("copied"))).toBe("City\tBoston");
	} finally {
		await browser.close();
	}
});
