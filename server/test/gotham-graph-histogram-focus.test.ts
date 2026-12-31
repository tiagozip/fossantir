import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Clear selection and Reset histogram keep keyboard focus on a live control", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/City/2")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "2", __title: "Boulder" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "2" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const label = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim() ?? document.activeElement?.tagName);
		const helper = page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Histogram" });
		await page.locator('[data-node="City:1"]').waitFor();
		if ((await helper.getAttribute("aria-pressed")) !== "true" && (await helper.getAttribute("aria-expanded")) !== "true") await helper.click();
		await page.locator('[data-node="City:1"] .gg-tile').click();
		const clear = page.getByRole("button", { name: "Clear selection" });
		await clear.focus();
		await page.keyboard.press("Enter");
		expect(await clear.getAttribute("aria-disabled")).toBe("true");
		expect(await label()).toBe("Clear selection");
		await page.keyboard.press("Enter");
		expect(await label()).toBe("Clear selection");
		await page.locator('[data-node="City:1"] .gg-tile').click();
		const drill = page.getByRole("button", { name: "Drill down into selection" });
		await drill.focus();
		await page.keyboard.press("Enter");
		const reset = page.getByRole("button", { name: "Reset histogram" });
		await reset.waitFor();
		await reset.focus();
		await page.keyboard.press("Enter");
		await reset.waitFor({ state: "detached" });
		expect(await label()).toBe("Drill down into selection");
		await drill.focus();
		await page.keyboard.press("Enter");
		await reset.waitFor();
		await page.getByRole("button", { name: "Clear selection" }).click();
		await reset.focus();
		await page.keyboard.press("Enter");
		await reset.waitFor({ state: "detached" });
		expect(await label()).toBe("Expand all");
	} finally {
		await browser.close();
	}
});
