import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps compact wrapped toolbar controls from covering bottom view buttons", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8904/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", titleProperty: "name", properties: {} }] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", name: "City one" }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8904/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("City");
		await page.locator(".gg-import-results button").first().click();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="City:1"]').waitFor();
		for (const height of [200, 180]) {
			await page.setViewportSize({ width: 640, height });
			const toolbar = page.locator(".gg-toolbar");
			const finder = page.locator(".gg-find");
			const corner = page.locator(".gg-corner-left");
			const boxes = await Promise.all([toolbar.boundingBox(), finder.boundingBox(), corner.boundingBox()]);
			const [toolbarBox, finderBox, cornerBox] = boxes;
			if (!toolbarBox || !finderBox || !cornerBox) throw new Error("Missing compact Graph frame");
			expect(toolbarBox.height).toBeGreaterThan(40);
			expect(finderBox.y + finderBox.height).toBeLessThanOrEqual(cornerBox.y);
			expect(await toolbar.evaluate((element) => element.scrollHeight)).toBeGreaterThan(await toolbar.evaluate((element) => element.clientHeight));
			const layout = toolbar.getByRole("button", { name: "Layout", exact: true });
			await layout.scrollIntoViewIfNeeded();
			await layout.click();
			await page.getByRole("menuitem", { name: "Circle", exact: true }).click();
			await page.getByRole("button", { name: "Collapse toolbar" }).click();
			await page.getByRole("button", { name: "Expand toolbar" }).click();
			await finder.getByRole("textbox", { name: "Find objects to add" }).fill("ab");
			await page.locator(".gg-import").waitFor();
			await finder.getByRole("textbox", { name: "Find objects to add" }).fill("");
			const hits = await page.locator(".gg-corner-left button").evaluateAll((buttons) => buttons.map((button) => {
				const bounds = button.getBoundingClientRect();
				const target = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
				return button.contains(target);
			}));
			expect(hits).toEqual([true, true, true]);
		}
		await page.getByRole("button", { name: "Table", exact: true }).click();
		expect(await page.getByRole("region", { name: "Table" }).count()).toBe(1);
		await page.getByRole("button", { name: "Close", exact: true }).click();
		await page.setViewportSize({ width: 959, height: 130 });
		await page.getByRole("button", { name: "Collapse toolbar", exact: true }).click();
		await page.getByRole("button", { name: "Collapse search", exact: true }).click();
		const add = page.getByRole("button", { name: "Add objects", exact: true });
		expect(await add.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
		})).toBe(true);
		await add.click();
		expect(await page.getByPlaceholder("Find artifacts, objects and links…").count()).toBe(1);
	} finally {
		await browser.close();
	}
});
