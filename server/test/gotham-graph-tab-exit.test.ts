import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Tab and Escape-then-Tab leave a toolbar menu for the next toolbar control", async () => {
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
		const layout = page.getByRole("button", { name: "Layout", exact: true });
		const menu = page.locator(".gg-drop-popover");
		const focusLabel = () => page.evaluate(() => {
			const active = document.activeElement as HTMLElement | null;
			return { label: active?.getAttribute("aria-label") ?? "", inPortal: !!active?.closest(".bp6-portal") };
		});
		await layout.waitFor();
		await layout.focus();
		await page.keyboard.press("Space");
		await menu.waitFor({ state: "visible" });
		await page.waitForFunction(() => document.activeElement?.closest(".bp6-portal") && document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("Tab");
		await menu.waitFor({ state: "hidden" });
		const after = await focusLabel();
		expect(after.inPortal).toBe(false);
		expect(after.label).toBe("Layout");
		await layout.focus();
		await page.keyboard.press("Space");
		await menu.waitFor({ state: "visible" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem");
		await page.keyboard.press("Shift+Tab");
		await menu.waitFor({ state: "hidden" });
		const back = await focusLabel();
		expect(back.inPortal).toBe(false);
		expect(back.label).toBe("Layout");
		let stuck = 0;
		for (let cycle = 0; cycle < 20; cycle++) {
			await layout.focus();
			await page.keyboard.press("Space");
			await menu.waitFor({ state: "visible" });
			await page.keyboard.press("Escape");
			await page.keyboard.press("Tab");
			await page.waitForTimeout(40);
			if ((await focusLabel()).inPortal) {
				await page.keyboard.press("Tab");
				await page.waitForTimeout(60);
				if ((await focusLabel()).inPortal) stuck++;
			}
			await page.keyboard.press("Escape");
		}
		expect(stuck).toBe(0);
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
