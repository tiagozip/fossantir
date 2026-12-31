import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("maximizes and restores the Timeline drawer without losing its controls", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1139, height: 648 } });
		await page.route("http://localhost:8904/**", (route) => route.fulfill(route.request().isNavigationRequest()
			? { contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' }
			: { json: { data: [] } }));
		await page.goto("http://localhost:8904/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Close helper" }).click();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		const drawer = page.locator(".gg-timeline-drawer");
		expect(await drawer.boundingBox()).toMatchObject({ x: 5, y: 326, width: 1129, height: 315 });
		const legend = drawer.locator(".gg-legend");
		expect(await legend.boundingBox()).toMatchObject({ x: 870, width: 263 });
		expect(await legend.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("rgb(54, 58, 64) -1px 0px 0px 0px, rgb(72, 75, 82) 1px 0px 0px 0px inset");
		await page.getByRole("button", { name: "Maximize Timeline", exact: true }).click();
		expect(await drawer.boundingBox()).toMatchObject({ x: 5, y: 37, width: 1129, height: 604 });
		await page.getByRole("button", { name: "Restore Timeline", exact: true }).click();
		expect(await drawer.boundingBox()).toMatchObject({ y: 326, height: 315 });
		await page.getByRole("button", { name: "Maximize Timeline", exact: true }).click();
		await page.setViewportSize({ width: 400, height: 240 });
		for (const name of ["Restore Timeline", "Close"]) {
			expect(await drawer.getByRole("button", { name, exact: true }).evaluate((button) => {
				const box = button.getBoundingClientRect();
				return box.top >= 0 && box.bottom <= window.innerHeight && box.left >= 0 && box.right <= window.innerWidth;
			})).toBe(true);
		}
		await drawer.getByRole("button", { name: "Close", exact: true }).click();
		await page.getByRole("button", { name: "Timeline", exact: true }).click();
		expect(await page.getByRole("button", { name: "Maximize Timeline", exact: true }).isVisible()).toBe(true);
	} finally {
		await browser.close();
	}
});
