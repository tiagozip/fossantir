import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("canvas select all and delete work without a node focused, but not while typing", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path.startsWith("/workspace/")) return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			const match = path.match(/\/objects\/City\/(\w+)$/);
			if (match) return route.fulfill({ json: { __apiName: "City", __primaryKey: match[1], __title: `City ${match[1]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "a" }, { type: "City", pk: "b" }])));
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:b"]').waitFor();
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("z");
		await page.keyboard.press("Control+a");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(0);
		await page.getByPlaceholder("Find artifacts, objects and links…").press("Escape");
		await page.locator(".gg-canvas").click({ position: { x: 10, y: 10 } });
		await page.keyboard.press("Control+a");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(2);
		await page.keyboard.press("Backspace");
		expect(await page.locator("[data-node]").count()).toBe(0);
	} finally {
		await browser.close();
	}
});
