import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a double submit of the edit label dialog records one edit and reopens clean", async () => {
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
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		await node.click();
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: /Edit label/ }).click();
		const input = page.getByRole("textbox", { name: "Object label" });
		await input.fill("Hub");
		await page.getByRole("button", { name: "Save", exact: true }).evaluate((button: HTMLElement) => {
			button.click();
			button.click();
		});
		await page.waitForTimeout(200);
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "History" }).click();
		await page.waitForTimeout(150);
		expect(await page.getByText("Edited object label").count()).toBe(1);
		await node.focus();
		await page.keyboard.press("Shift+F10");
		await page.getByRole("menuitem", { name: /Edit label/ }).click();
		expect(await page.getByRole("textbox", { name: "Object label" }).inputValue()).toBe("Hub");
	} finally {
		await browser.close();
	}
});
