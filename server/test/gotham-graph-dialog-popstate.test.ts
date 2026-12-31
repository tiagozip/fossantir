import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("browser back dismisses the layout options and new list dialogs", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const back = async () => {
			await page.evaluate(() => history.pushState({}, "", location.href));
			await page.evaluate(() => history.back());
		};
		await page.locator('[data-node="City:1"]').waitFor();
		await page.getByRole("button", { name: "Layout", exact: true }).click();
		await page.getByRole("menuitem", { name: "Layout options…" }).click();
		const layoutOptions = page.locator(".gg-layout-options");
		await layoutOptions.waitFor({ state: "visible" });
		await back();
		await layoutOptions.waitFor({ state: "hidden", timeout: 4000 });
		expect(await page.evaluate(() => !!document.querySelector(".bp6-portal [role=dialog]"))).toBe(false);
		await page.locator(".gg-row").first().click({ button: "right" });
		await page.getByRole("menuitem", { name: "Build list from current selection" }).click();
		const listDialog = page.getByRole("dialog", { name: "New list" });
		await listDialog.waitFor({ state: "visible" });
		await back();
		await listDialog.waitFor({ state: "hidden", timeout: 4000 });
		expect(await page.evaluate(() => !!document.querySelector(".bp6-portal [role=dialog]"))).toBe(false);
	} finally {
		await browser.close();
	}
});
