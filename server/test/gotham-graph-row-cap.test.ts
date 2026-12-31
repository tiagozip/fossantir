import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("the histogram row cap defaults to five and the dropdown changes it without overflowing the tool row", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const types = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"];
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types.map((name) => ({ apiName: name, displayName: name, pluralDisplayName: `${name}s`, primaryKey: "id", titleProperty: "id", properties: {} })) } });
			const match = path.match(/\/objects\/(\w+)\/1$/);
			if (match) return route.fulfill({ json: { __apiName: match[1], __primaryKey: "1", __title: `${match[1]} one` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate((names) => localStorage.setItem("gotham.workspace", JSON.stringify(names.map((type) => ({ type, pk: "1" })))), types);
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="Hotel:1"]').waitFor();
		const rows = () => page.locator(".gg-rows").first().locator("li").count();
		expect(await rows()).toBe(5);
		await page.getByLabel("Rows shown by default").selectOption("2");
		expect(await rows()).toBe(2);
		expect(await page.getByRole("button", { name: "Show more…" }).first().count()).toBe(1);
		await page.getByLabel("Rows shown by default").selectOption("25");
		expect(await rows()).toBe(8);
		expect(await page.getByRole("button", { name: "Show more…" }).count()).toBe(0);
		await page.locator(".gg-row").first().click();
		await page.getByRole("button", { name: "Drill down into selection" }).click();
		await page.getByRole("button", { name: "Reset histogram" }).waitFor();
		const tools = await page.locator(".gg-panel-tools").evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
		expect(tools.sw).toBeLessThanOrEqual(tools.cw);
		expect(await page.getByRole("button", { name: "Clear selection", exact: true }).isDisabled()).toBe(false);
		for (const width of [320, 400, 401, 480]) {
			await page.setViewportSize({ width, height: 500 });
			expect(await page.locator(".gg-panel-tools").evaluate((el) => {
				const bounds = el.getBoundingClientRect();
				return [...el.querySelectorAll("button, select")].every((control) => {
					const box = control.getBoundingClientRect();
					return box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom && control.scrollWidth <= control.clientWidth;
				});
			})).toBe(true);
		}
	} finally {
		await browser.close();
	}
});
