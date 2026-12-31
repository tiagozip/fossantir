import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a tall toolbar menu stays inside a short viewport and scrolls to its last item", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const height = 300;
		const page = await browser.newPage({ viewport: { width: 400, height } });
		const object = { __apiName: "City", __primaryKey: "1", __title: "Boston" };
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: object });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.locator('[data-node="City:1"]').focus();
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Node size", exact: true }).click();
		const surface = page.locator(".gg-drop-popover").last();
		await surface.waitFor();
		const box = await surface.boundingBox();
		if (!box) throw new Error("Node size menu not found");
		expect(box.y + box.height).toBeLessThanOrEqual(height);
		const content = surface.locator(".bp6-popover-content");
		expect(await content.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		const last = surface.getByRole("menuitem", { name: "8", exact: true });
		await last.scrollIntoViewIfNeeded();
		await last.click();
		expect(await page.getByRole("button", { name: "Node size", exact: true }).textContent()).toContain("8");
	} finally {
		await browser.close();
	}
});
