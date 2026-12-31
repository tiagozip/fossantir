import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Finder keeps staged objects usable while more results are loading", async () => {
	const bundle = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/graph-finder-progress.tsx`], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	const links = Promise.withResolvers<void>();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const type = { apiName: "City", displayName: "City", primaryKey: "id", properties: {} };
		const boston = { __apiName: "City", __primaryKey: "1", __title: "Boston" };
		const salem = { __apiName: "City", __primaryKey: "2", __title: "Salem" };
		await page.route("http://localhost/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [boston] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "near", displayName: "Near", objectTypeApiName: "City" }] } });
			if (path.endsWith("/objects/City/1/links/near")) {
				await links.promise;
				return route.fulfill({ json: { data: [salem] } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/graph");
		await page.addStyleTag({ content: `${css}\n${own}` });
		await page.addScriptTag({ content: js });
		const input = page.getByRole("textbox", { name: "Find objects to add" });
		const rows = page.getByRole("group", { name: "Select objects to import" });
		const city = rows.getByRole("button", { name: "Boston City", exact: true });
		const status = page.locator(".gg-import-loading");
		const add = page.getByRole("button", { name: "Import", exact: true });
		await input.fill("Boston");
		await city.waitFor();
		expect(await status.count()).toBe(1);
		expect(await status.textContent()).toContain("Searching for more results");
		await city.press("Enter");
		expect(await add.isEnabled()).toBe(true);
		links.resolve();
		await rows.getByRole("button", { name: /Boston — Near — Salem/ }).waitFor();
		await status.waitFor({ state: "detached" });
		expect(await city.getAttribute("aria-pressed")).toBe("true");
		await add.press("Enter");
		expect(await page.locator("#root").getAttribute("data-imported")).toBe('["1"]');
	} finally {
		links.resolve();
		await browser.close();
	}
});
