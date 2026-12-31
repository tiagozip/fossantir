import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("selected node menu keeps the search around row highlighted while its submenu is open", async () => {
	const bundle = await Bun.build({
		entrypoints: [new URL("web/gotham/main.tsx", root).pathname],
		target: "browser",
		format: "iife",
		define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" },
	});
	expect(bundle.success).toBe(true);
	const js = await bundle.outputs.find((o) => o.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Graph bundle was not emitted");
	const styles = await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/graph.css"].map((path) => Bun.file(new URL(path, root)).text()));
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const obj = { __apiName: "sites", __primaryKey: "1", __title: "Coastal site" };
		await page.route("http://localhost/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/sites/1")) return route.fulfill({ json: obj });
			if (path.endsWith("/graphs")) return route.fulfill({ json: { data: [] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "sites", pk: "1" }])));
		const regular = Buffer.from(await Bun.file(new URL("bundles/frontend/63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23.woff2", root)).arrayBuffer()).toString("base64");
		const semibold = Buffer.from(await Bun.file(new URL("bundles/frontend/a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11.woff2", root)).arrayBuffer()).toString("base64");
		await page.addStyleTag({ content: `${styles.join("\n")}\n@font-face{font-family:source-sans-pro;font-weight:400;src:url(data:font/woff2;base64,${regular}) format('woff2')}@font-face{font-family:source-sans-pro;font-weight:600;src:url(data:font/woff2;base64,${semibold}) format('woff2')}` });
		await page.evaluate(() => document.fonts.ready);
		await page.addScriptTag({ content: js });
		const node = page.locator("[data-node]");
		await node.focus();
		await page.keyboard.press("Shift+F10");
		const menu = page.locator(".gg-context-menu .gg-menu");
		await menu.waitFor({ state: "visible" });
		expect(await node.getAttribute("aria-pressed")).toBe("true");
		await page.getByRole("menuitem", { name: "Add selection as filter" }).waitFor();
		await page.waitForFunction(() => document.activeElement?.textContent?.includes("Add selection as filter"));
		await page.keyboard.press("ArrowDown");
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim().startsWith("Select on graph"))).toBe(true);
		await page.keyboard.press("ArrowUp");
		expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe("Add selection as filter");
		expect(await menu.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(47, 51, 60)");
		expect(await menu.evaluate((el) => getComputedStyle(el).minWidth)).toBe("120px");
		expect(await menu.locator(".bp6-menu-header h6").first().evaluate((el) => getComputedStyle(el).fontWeight)).toBe("400");
		const search = menu.getByText("Search around", { exact: true });
		await search.hover();
		const link = search.locator("xpath=ancestor::li[1]").locator(".bp6-popover-content .bp6-menu-item").first();
		await link.hover();
		expect(await search.locator("..").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(58, 62, 71)");
		expect(await link.locator("xpath=ancestor::ul[1]").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(47, 51, 60)");
		const layersItem = menu.getByText("Layers", { exact: true });
		expect(await layersItem.locator("..").locator(".bp6-submenu-icon").count()).toBe(1);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.hasAttribute("data-node"));
		await node.focus();
		await page.keyboard.press("ContextMenu");
		await menu.waitFor({ state: "visible" });
		expect(await node.getAttribute("aria-pressed")).toBe("true");
		await search.hover();
		await link.hover();
		if (process.env.GRAPH_MENU_CAPTURE) {
			const bounds = await menu.boundingBox();
			if (!bounds) throw new Error("Menu has no bounds");
			console.log("menu bounds", bounds);
			const clip = { x: bounds.x, y: bounds.y, width: 242, height: 283 };
			await page.screenshot({ path: `${process.env.GRAPH_MENU_CAPTURE}/menu-after.png`, clip });
			await page.addStyleTag({ content: ".gg-menu.bp6-menu{min-width:200px;padding:4px;font-size:14px}.gg-context-menu .bp6-menu-item{padding:4px 8px;line-height:22px}.gg-context-menu .bp6-menu-item-icon{height:22px;margin-right:8px}.gg-context-menu .bp6-menu-item-icon svg,.gg-context-menu .bp6-submenu-icon svg{width:16px;height:16px}.gg-context-menu .bp6-menu-divider{margin:4px -4px}.gg-context-menu .bp6-menu-header>h6{margin:5px 8px;font-size:12px}.bp6-dark .gg-context-menu .bp6-menu-item:not(.bp6-disabled):hover,.bp6-dark .gg-context-menu .bp6-submenu .bp6-popover-target.bp6-popover-open>.bp6-menu-item:not(.bp6-disabled){background:rgba(143,153,168,.15)}" });
			await page.screenshot({ path: `${process.env.GRAPH_MENU_CAPTURE}/menu-before.png`, clip });
		} else {
			await layersItem.hover();
			const openLayers = page.locator(".bp6-popover-content").getByText("Open layers", { exact: true });
			await openLayers.waitFor();
			await openLayers.click();
			await menu.waitFor({ state: "hidden" });
			await page.getByRole("complementary", { name: "Layers", exact: true }).getByText("Link labels", { exact: true }).waitFor();
		}
	} finally {
		await browser.close();
	}
});
