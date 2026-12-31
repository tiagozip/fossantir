import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps the full bottom controls clickable with the Table drawer open", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 800, height: 480 } });
		await page.route("http://localhost:8904/**", (route) => route.fulfill(route.request().isNavigationRequest() ? { contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' } : { json: { data: [] } }));
		await page.goto("http://localhost:8904/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		for (const [width, height] of [[800, 480], [400, 300], [1157, 648]]) {
			await page.setViewportSize({ width, height });
			await page.getByRole("button", { name: "Table", exact: true }).click();
			const result = await page.locator(".gg-corner-left button").evaluateAll((buttons) => buttons.map((button) => {
				const bounds = button.getBoundingClientRect();
				const point = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 1);
				return button.contains(point);
			}));
			expect(result).toEqual([true, true, true]);
			await page.getByRole("button", { name: "Close", exact: true }).click();
		}
	} finally {
		await browser.close();
	}
});
