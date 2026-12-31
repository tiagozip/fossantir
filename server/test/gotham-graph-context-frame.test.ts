import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("keeps compact node context commands scrollable inside the viewport", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const css = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !css) throw new Error("Missing Graph bundle");
	const blueprint = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const longDestination = { apiName: "LongType", displayName: "VeryLongUnbrokenOntologyLinkedObjectTypeDisplayNameExceedingCompactViewportWidth", pluralDisplayName: "VeryLongUnbrokenOntologyLinkedObjectTypeDisplayNameExceedingCompactViewportWidth", primaryKey: "id", properties: {} };
		const destinations = [...Array.from({ length: 18 }, (_, index) => ({ apiName: `Type${index}`, displayName: `Type ${String(index).padStart(2, "0")}`, primaryKey: "id", properties: {} })), longDestination];
		await page.route("http://localhost:8904/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }, ...destinations] } });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "1", __title: "City one" }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: destinations.map((type, index) => ({ apiName: `link${index}`, displayName: `Link ${index}`, objectTypeApiName: type.apiName, cardinality: "MANY" })) } });
			if (path.endsWith("/links/link17")) return route.fulfill({ json: { data: [{ __apiName: "Type17", __primaryKey: "linked", __title: "Linked destination" }] } });
			const linked = path.match(/\/links\/link(\d+)$/)?.[1];
			if (linked) return route.fulfill({ json: { data: [{ __apiName: destinations[Number(linked)].apiName, __primaryKey: `linked${linked}`, __title: `Linked ${linked}` }] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8904/workspace/graph");
		await page.addStyleTag({ content: `${blueprint}\n${css}` });
		await page.addScriptTag({ content: js });
		await page.getByPlaceholder("Find artifacts, objects and links…").fill("City");
		await page.locator(".gg-import-results button").click();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		const node = page.locator('[data-node="City:1"]');
		await node.waitFor();
		for (const [width, height] of [[400, 200], [320, 200], [1157, 220]]) {
			await page.setViewportSize({ width, height });
			await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
			await node.focus();
			await page.keyboard.press("Shift+F10");
			const menu = page.locator(".gg-context-menu .gg-menu");
			await menu.waitFor();
			const bounds = await menu.boundingBox();
			if (!bounds) throw new Error("Missing context menu");
			expect(bounds.y).toBeGreaterThanOrEqual(0);
			expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
			if (width === 400) {
				await menu.getByText("Search around", { exact: true }).hover();
				await page.getByText("Entities", { exact: true }).hover();
				await page.getByText("All objects", { exact: true }).hover();
				const lastType = page.getByText("Type 17", { exact: true });
				await lastType.waitFor();
				const submenu = lastType.locator("xpath=ancestor::ul[1]");
				const submenuBox = await submenu.boundingBox();
				if (!submenuBox) throw new Error("Missing linked-type submenu");
				expect(submenuBox.y).toBeGreaterThanOrEqual(0);
				expect(submenuBox.y + submenuBox.height).toBeLessThanOrEqual(height);
				expect(submenuBox.width).toBeLessThanOrEqual(width - 16);
				expect(submenuBox.x).toBeGreaterThanOrEqual(0);
				expect(submenuBox.x + submenuBox.width).toBeLessThanOrEqual(width);
				expect(await submenu.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
				await lastType.locator("xpath=ancestor::a[1]").focus();
				expect(await submenu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
				expect(await lastType.evaluate((element) => {
					const bounds = element.getBoundingClientRect();
					const target = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
					return element.closest("a")?.contains(target);
				})).toBe(true);
				await lastType.click();
				await page.locator('[data-node="Type17:linked"]').waitFor();
				await node.focus();
				await page.keyboard.press("Shift+F10");
				await menu.waitFor();
				await page.keyboard.press("Escape");
				await menu.waitFor({ state: "detached" });
				await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "City:1");
				await node.focus();
				await page.keyboard.press("Shift+F10");
				await menu.waitFor();
			}
			await page.getByRole("menuitem", { name: "Remove", exact: true }).focus();
			expect(await menu.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "detached" });
		}
		await page.setViewportSize({ width: 1143, height: 691 });
		await node.focus();
		await page.keyboard.press("Shift+F10");
		const search = page.locator(".gg-context-menu .gg-menu").getByText("Search around", { exact: true });
		await search.hover();
		const entities = search.locator("xpath=ancestor::li[1]").locator(".bp6-popover-content").getByText("Entities", { exact: true });
		await entities.hover();
		await page.getByText("All objects", { exact: true }).waitFor();
		expect(await page.locator(".gg-context-menu .gg-menu").evaluate((element) => element.scrollHeight === element.clientHeight)).toBe(true);
	} finally {
		await browser.close();
	}
});
