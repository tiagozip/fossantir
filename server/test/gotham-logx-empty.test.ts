import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

test("LogX distinguishes filtered and empty shipment boards without hiding filters", async () => {
	const server = await startServer("fossantir_test_gotham_logx_empty", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "logx-empty-pass",
		FOSSANTIR_PRODUCT: "gotham",
	});
	const browser = await chromium.launch();
	try {
		const { cookie } = await login(server.origin, "admin", "logx-empty-pass");
		const [name, value] = cookie.split("=");
		const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
		await context.addCookies([{ name, value, domain: "localhost", path: "/" }]);
		const page = await context.newPage();
		await page.route("**/objects/stores?*", (route) => route.fulfill({ json: { data: [{ __apiName: "stores", __primaryKey: "1", city: "Harbor", lat: 40, lon: 0 }] } }));
		await page.route("**/objects/products?*", (route) => route.fulfill({ json: { data: [{ __apiName: "products", __primaryKey: "1", name: "Cable", category: "Hardware" }] } }));
		await page.route("**/objects/orders?*", (route) => route.fulfill({ json: { data: [{ __apiName: "orders", __primaryKey: "1", product_id: "1", status: "pending", ordered_at: "2026-01-01", quantity: 1 }] } }));
		await page.goto(`${server.origin}/workspace/logx`);
		const cards = page.locator(".gx-lx-card");
		await cards.first().waitFor();
		expect(await cards.count()).toBe(1);
		const search = page.getByRole("textbox", { name: "Search shipments" });
		await search.fill("not-a-shipment");
		expect(await cards.count()).toBe(0);
		expect(await page.getByRole("heading", { name: "No shipments match", exact: true }).count()).toBe(1);
		expect(await page.getByText("Change or clear your filters to see shipments.", { exact: true }).count()).toBe(1);
		await page.getByRole("button", { name: "Clear filters" }).press("Enter");
		await cards.first().waitFor();
		expect(await search.inputValue()).toBe("");
		expect(await search.evaluate((element) => element === document.activeElement)).toBe(true);
		expect(await page.getByRole("heading", { name: "No shipments match", exact: true }).count()).toBe(0);
		expect(await cards.count()).toBe(1);
		await page.route("**/objects/orders?*", (route) => route.fulfill({ json: { data: [{ __apiName: "orders", __primaryKey: "2", status: "cancelled" }] } }));
		await page.reload();
		await page.getByRole("button", { name: "Board view", exact: true }).waitFor();
		expect(await page.getByRole("heading", { name: "No shipments", exact: true }).count()).toBe(1);
		expect(await page.getByRole("heading", { name: "No shipments match", exact: true }).count()).toBe(0);
		expect(await page.getByRole("button", { name: "Clear filters" }).count()).toBe(0);
		await page.getByRole("button", { name: "Stock levels", exact: true }).click();
		expect(await page.locator(".gx-lx-table tbody tr").count()).toBe(1);
		await search.fill("not-a-shipment");
		await page.getByRole("heading", { name: "No stock lines match" }).waitFor();
		expect(await page.getByRole("heading", { name: "No shipments", exact: true }).count()).toBe(0);
	} finally {
		await browser.close();
		await server.stop();
	}
}, 240_000);
