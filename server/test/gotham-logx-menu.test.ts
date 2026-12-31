import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

test("LogX store filter remains scrollable with many stores", async () => {
	const server = await startServer("fossantir_test_gotham_logx_menu", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "logx-menu-pass",
		FOSSANTIR_PRODUCT: "gotham",
	});
	const browser = await chromium.launch();
	try {
		const { cookie } = await login(server.origin, "admin", "logx-menu-pass");
		const [name, value] = cookie.split("=");
		const context = await browser.newContext({ viewport: { width: 1280, height: 600 } });
		await context.addCookies([{ name, value, domain: "localhost", path: "/" }]);
		const page = await context.newPage();
		const longCity = "Warehouse".repeat(100);
		await page.route("**/objects/stores?*", (route) =>
			route.fulfill({
				json: { data: Array.from({ length: 100 }, (_, i) => ({ __apiName: "stores", __primaryKey: String(i + 1), city: i === 98 ? longCity : `Store ${i + 1}`, lat: 40, lon: 0 })) },
			}),
		);
		await page.goto(`${server.origin}/workspace/logx`);
		await page.getByRole("button", { name: "Board view", exact: true }).waitFor();
		expect(await page.getByRole("button", { name: "Board view", exact: true }).getAttribute("aria-pressed")).toBe("true");
		for (const label of ["Stock levels", "Map view", "Board view"]) {
			const view = page.getByRole("button", { name: label, exact: true });
			await view.press("Enter");
			expect(await view.getAttribute("aria-pressed")).toBe("true");
			expect(await page.locator(".gx-wb-view [aria-pressed=true]").count()).toBe(1);
		}
		await page.getByRole("button", { name: "All stores", exact: true }).click();
		expect(await page.locator(".gx-lx-store-row[aria-pressed=true]").count()).toBe(0);
		const menu = page.locator(".bp6-popover .gx-lx-filter-menu");
		await menu.waitFor();
		const before = await menu.evaluate((el) => ({ visible: el.clientHeight, content: el.scrollHeight, bottom: el.getBoundingClientRect().bottom, viewport: innerHeight, width: el.clientWidth, viewportWidth: innerWidth }));
		expect(before.content).toBeGreaterThan(before.visible);
		expect(before.bottom).toBeLessThanOrEqual(before.viewport);
		expect(before.width).toBeLessThanOrEqual(before.viewportWidth - 16);
		await menu.evaluate((el) => (el.scrollTop = el.scrollHeight));
		expect(await menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
		await page.getByRole("menuitemradio", { name: `${longCity} #99`, exact: true }).click();
		expect(await page.locator(".gx-wb-drop").first().textContent()).toContain(longCity);
		expect(await page.locator(".gx-lx-store-row[aria-pressed=true]").count()).toBe(1);
		expect(await page.locator(".gx-lx-store-row[aria-pressed=true]").textContent()).toContain(longCity);
		const clear = page.getByRole("button", { name: "Clear filters" });
		await clear.focus();
		await page.keyboard.press("Enter");
		expect(await page.locator(".gx-lx-store-row[aria-pressed=true]").count()).toBe(0);
		expect(await page.getByRole("textbox", { name: "Search shipments" }).evaluate((el) => el === document.activeElement)).toBe(true);
		await page.waitForTimeout(250);
		for (const at of [0, 1]) {
			const trigger = page.locator(".gx-wb-drop").nth(at);
			await trigger.focus();
			await page.keyboard.press("Enter");
			await menu.waitFor({ state: "visible" });
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			expect(await menu.getByRole("menuitemradio", { checked: true }).count()).toBe(1);
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-checked"))).toBe("true");
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toMatch(/^All (stores|categories)$/);
			await page.keyboard.press("ArrowDown");
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).not.toMatch(/^All (stores|categories)$/);
			await page.keyboard.press("Home");
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toMatch(/^All (stores|categories)$/);
			await page.keyboard.press("End");
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).not.toMatch(/^All (stores|categories)$/);
			await page.keyboard.press("ArrowDown");
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toMatch(/^All (stores|categories)$/);
			await page.keyboard.press("ArrowUp");
			expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).not.toMatch(/^All (stores|categories)$/);
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			expect(await trigger.evaluate((el) => el === document.activeElement)).toBe(true);
			await page.keyboard.press("Enter");
			await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitemradio");
			await page.keyboard.press("ArrowDown");
			expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-checked"))).toBe("false");
			const choice = await page.evaluate(() => document.activeElement?.textContent?.trim());
			await page.keyboard.press("Enter");
			await menu.waitFor({ state: "hidden" });
			const label = (await trigger.textContent())?.trim();
			expect(choice).toBeTruthy();
			expect(choice).toContain(label ?? "");
			await trigger.press("Enter");
			await menu.waitFor({ state: "visible" });
			expect(await menu.getByRole("menuitemradio", { checked: true }).allTextContents()).toEqual([choice]);
			await page.waitForFunction((label) => document.activeElement?.getAttribute("role") === "menuitemradio" && document.activeElement?.textContent?.trim() === label, choice);
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
			await clear.focus();
			await page.keyboard.press("Enter");
			expect(await page.getByRole("textbox", { name: "Search shipments" }).evaluate((el) => el === document.activeElement)).toBe(true);
		}
		const artifact = page.getByRole("button", { name: "Artifact actions", exact: true });
		await artifact.focus();
		await page.keyboard.press("Enter");
		await page.waitForFunction(() => document.activeElement?.textContent === "Save");
		for (const [key, label] of [["ArrowDown", "Save to…"], ["ArrowDown", "Open…"], ["ArrowDown", "Copy link"], ["End", "Open in new window"], ["ArrowDown", "Save"], ["ArrowUp", "Open in new window"], ["Home", "Save"]]) {
			await page.keyboard.press(key);
			expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(label);
		}
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Artifact actions");
		expect(await artifact.evaluate((el) => el === document.activeElement)).toBe(true);
		const search = page.getByRole("textbox", { name: "Search shipments" });
		await page.locator(".gx-wb-drop").first().click();
		await menu.waitFor({ state: "visible" });
		await search.click();
		await menu.waitFor({ state: "hidden" });
		await page.waitForTimeout(350);
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
		for (const at of [0, 1]) {
			await page.locator(".gx-wb-drop").nth(at).click();
			await menu.waitFor({ state: "visible" });
			const other = page.locator(".gx-wb-drop").nth(1 - at);
			await other.locator("svg").click();
			await page.waitForTimeout(350);
			expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("menuitemradio");
			const lowStock = page.getByRole("button", { name: "Low stock" });
			await lowStock.locator("svg").click();
			await menu.waitFor({ state: "hidden" });
			await page.waitForTimeout(350);
			expect(await lowStock.evaluate((el) => el === document.activeElement)).toBe(true);
		}
		for (const at of [0, 1]) {
			await search.fill("store");
			await page.locator(".gx-wb-drop").nth(at).click();
			await menu.waitFor({ state: "visible" });
			await clear.click();
			await menu.waitFor({ state: "hidden" });
			await page.waitForTimeout(350);
			expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
		}
		await artifact.click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).waitFor();
		await search.click();
		await page.waitForTimeout(350);
		expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
		await artifact.click();
		await page.getByRole("menuitem", { name: "Save", exact: true }).waitFor();
		const lowStock = page.getByRole("button", { name: "Low stock" });
		await lowStock.locator("svg").click();
		await page.waitForTimeout(350);
		expect(await lowStock.evaluate((el) => el === document.activeElement)).toBe(true);
		await artifact.click();
		await page.getByRole("menuitem", { name: "Open…", exact: true }).click();
		await page.getByRole("dialog").waitFor();
		expect(await page.getByPlaceholder("Search by name").evaluate((el) => el === document.activeElement)).toBe(true);
		await page.keyboard.press("Escape");
		await page.getByRole("dialog").waitFor({ state: "hidden" });
		await page.route("**/objects/stores?*", (route) => route.fulfill({ json: { data: [] } }));
		await page.route("**/objects/products?*", (route) => route.fulfill({ json: { data: [] } }));
		await page.route("**/objects/orders?*", (route) => route.fulfill({ json: { data: [] } }));
		await page.reload();
		for (const [triggerName, empty] of [["All stores", "No stores available"], ["All categories", "No categories available"]]) {
			const trigger = page.getByRole("button", { name: triggerName, exact: true });
			await trigger.focus();
			await page.keyboard.press("Enter");
			await page.getByText(empty, { exact: true }).waitFor();
			expect(await page.getByRole("menuitem", { name: empty, exact: true }).getAttribute("aria-disabled")).toBe("true");
			await page.waitForFunction((label) => document.activeElement?.getAttribute("role") === "menuitemradio" && document.activeElement?.textContent === label, triggerName);
			await page.keyboard.press("ArrowDown");
			expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(triggerName);
			await page.keyboard.press("Escape");
			await menu.waitFor({ state: "hidden" });
		}
	} finally {
		await browser.close();
		await server.stop();
	}
}, 240_000);
