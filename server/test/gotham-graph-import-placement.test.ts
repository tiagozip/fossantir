import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("import places staged objects in the current view after panning and zooming", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 691 } });
		const type = { apiName: "City", displayName: "City", primaryKey: "id", properties: {} };
		const object = { __apiName: "City", __primaryKey: "boston", __title: "Boston" };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [type] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [object] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const canvas = page.locator(".gg-canvas");
		const box = await canvas.boundingBox();
		if (!box) throw new Error("Missing canvas bounds");
		for (const _ of [0, 1, 2]) {
			await page.mouse.move(box.x + 200, box.y + 300);
			await page.mouse.down({ button: "middle" });
			await page.mouse.move(box.x + 650, box.y + 300, { steps: 5 });
			await page.mouse.up({ button: "middle" });
		}
		for (const _ of [0, 1, 2, 3, 4, 5, 6]) await page.getByRole("button", { name: "Zoom in", exact: true }).click();
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("Bo");
		await page.locator(".gg-import-results button").click();
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.getByRole("button", { name: "Import", exact: true }).click();
		const center = await page.locator('[data-node="City:boston"]').evaluate((node) => {
			const tile = node.querySelector(".gg-tile")?.getBoundingClientRect();
			if (!tile) throw new Error("Missing node tile");
			return { x: tile.x + tile.width / 2, y: tile.y + tile.height / 2 };
		});
		expect(center.x).toBeGreaterThan(box.x);
		expect(center.x).toBeLessThan(box.x + box.width);
		expect(center.y).toBeGreaterThan(box.y);
		expect(center.y).toBeLessThan(box.y + box.height);
		expect(await page.locator(".gg-import-results:visible").count()).toBe(0);
		expect(await page.getByPlaceholder("Find artifacts, objects and links…").inputValue()).toBe("");
	} finally {
		await browser.close();
	}
});
