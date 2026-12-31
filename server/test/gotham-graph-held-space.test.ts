import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("a Space press that opens a toolbar menu does not reopen it after Escape and release", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const layout = page.getByRole("button", { name: "Layout" }).first();
		await layout.waitFor();
		for (let round = 0; round < 3; round++) {
			await layout.focus();
			await page.keyboard.down("Space");
			await page.getByRole("menuitem", { name: "Force" }).first().waitFor();
			await page.keyboard.press("Escape");
			await page.waitForFunction(() => document.querySelectorAll(".bp6-popover-content [role=menuitem]").length === 0);
			await page.keyboard.up("Space");
			await page.waitForTimeout(250);
			expect(await page.getByRole("menuitem", { name: "Force" }).count()).toBe(0);
			expect(await layout.getAttribute("aria-expanded")).toBe("false");
		}
		await layout.click();
		await page.getByRole("menuitem", { name: "Force" }).first().waitFor();
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.querySelectorAll(".bp6-popover-content [role=menuitem]").length === 0);
		await layout.press("Enter");
		await page.getByRole("menuitem", { name: "Force" }).first().waitFor();
		await page.keyboard.press("Escape");
	} finally {
		await browser.close();
	}
});
