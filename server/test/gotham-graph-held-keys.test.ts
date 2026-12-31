import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a toolbar menu opened with a held Space stays closed after Escape", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const menu = page.locator(".gg-drop-popover");
		for (const name of ["Layout", "Node size", "Link width"]) {
			const trigger = page.getByRole("button", { name, exact: true });
			await trigger.waitFor();
			await trigger.focus();
			await page.keyboard.down("Space");
			await menu.waitFor({ state: "visible" });
			await page.waitForFunction(() => !!document.activeElement?.closest(".bp6-portal"));
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
			await page.keyboard.up("Space");
			await page.waitForTimeout(250);
			expect(await menu.count()).toBe(0);
			expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);
		}
		const layout = page.getByRole("button", { name: "Layout", exact: true });
		await layout.focus();
		await page.keyboard.press("Space");
		await menu.waitFor({ state: "visible" });
		await page.getByRole("menuitem", { name: "Grid" }).click();
		await menu.waitFor({ state: "hidden" });
		await layout.focus();
		await page.keyboard.press("Space");
		await menu.waitFor({ state: "visible" });
		expect(await menu.count()).toBe(1);
	} finally {
		await browser.close();
	}
});
