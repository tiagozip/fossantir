import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("the finder spinner uses system colors in forced colors", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		for (const colorScheme of ["dark", "light"] as const) {
			const page = await browser.newPage({ viewport: { width: 1143, height: 691 }, forcedColors: "active", colorScheme });
			const types = [{ apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } }];
			await page.route("http://localhost:8907/**", async (route) => {
				const path = new URL(route.request().url()).pathname;
				if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
				if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types } });
				if (path.includes("/objects/org")) {
					await new Promise((resolve) => setTimeout(resolve, 20000));
					return route.fulfill({ json: { data: [] } });
				}
				return route.fulfill({ json: { data: [] } });
			});
			await page.goto("http://localhost:8907/workspace/graph");
			await page.addStyleTag({ content: `${core}\n${own}` });
			await page.addScriptTag({ content: js });
			await page.getByLabel("Find objects to add").fill("org");
			const spinner = page.locator(".gg-import-loading .bp6-spinner");
			await spinner.waitFor({ timeout: 20000 });
			const paint = await spinner.evaluate((el) => {
				const head = el.querySelector(".bp6-spinner-head") as SVGElement;
				const track = el.querySelector(".bp6-spinner-track") as SVGElement;
				const canvasText = getComputedStyle(el.ownerDocument.body).color;
				return { head: getComputedStyle(head).stroke, track: getComputedStyle(track).stroke, canvasText };
			});
			expect(paint.head).toBe(paint.canvasText);
			expect(paint.track).toBe(paint.canvasText);
			await page.close();
		}
	} finally {
		await browser.close();
	}
}, 300000);
