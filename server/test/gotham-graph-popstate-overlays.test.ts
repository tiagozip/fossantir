import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("browser back dismisses the node menu, the finder results and the shortcut sheet", async () => {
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
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", __title: "Boston" }] } });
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
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "visible" });
		await back();
		await page.locator(".gg-context-menu .gg-menu").waitFor({ state: "hidden" });
		const input = page.getByPlaceholder("Find artifacts, objects and links…");
		await input.fill("Bo");
		await page.getByText("Boston").first().waitFor();
		await back();
		await page.locator("section.gg-import").waitFor({ state: "hidden" });
		await input.fill("");
		await page.locator("body").click({ position: { x: 5, y: 400 } });
		await page.keyboard.press("?");
		await page.locator(".gg-shortcut-sheet").waitFor({ state: "visible" });
		await back();
		await page.locator(".gg-shortcut-sheet").waitFor({ state: "hidden" });
		expect(await page.evaluate(() => !!document.querySelector(".bp6-portal [role=dialog]"))).toBe(false);
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: /Edit label/ }).click();
		const label = page.getByRole("textbox", { name: "Object label" });
		await label.waitFor({ state: "visible" });
		await back();
		await label.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
	}
});
