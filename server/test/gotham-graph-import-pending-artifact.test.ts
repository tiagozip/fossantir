import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Finder imports an object before an unrelated artifact reference finishes loading", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => { release = resolve; });
	try {
		const page = await browser.newPage();
		const obj = { __apiName: "City", __primaryKey: "1", __title: "Boston" };
		await page.route("http://localhost:8907/**", async (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [obj] } });
			if (path.endsWith("/objects/City/slow")) {
				await held;
				return route.fulfill({ json: { __apiName: "City", __primaryKey: "slow", __title: "Slow artifact object" } }).catch(() => {});
			}
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [{ id: "old", title: "Boston file", nodes: [{ type: "City", pk: "slow" }] }] } });
			if (path === "/compass/api/search") return route.fulfill({ json: [] });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const pending = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/objects/City/slow"));
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("Boston");
		await pending;
		await page.locator(".gg-import-results button").filter({ hasText: "Boston" }).click();
		expect(await page.getByLabel("Finder preview").count()).toBe(1);
		expect(await page.getByText("1 selected", { exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Import", exact: true }).click();
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		expect(await node.getAttribute("aria-pressed")).toBe("true");
		expect(await page.locator("[data-node]").count()).toBe(1);
		release();
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("Boston file");
		await page.locator(".gg-import-results button").filter({ hasText: "Boston file" }).waitFor();
		expect(await page.locator("[data-node]").count()).toBe(1);
	} finally {
		release();
		await browser.close();
	}
});
