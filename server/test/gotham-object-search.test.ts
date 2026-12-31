import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

test("shared object search ignores stale results and dismisses safely", async () => {
	const server = await startServer("fossantir_test_gotham_object_search", {
		FOSSANTIR_PRODUCT: "gotham",
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "object-search-pass",
		FOSSANTIR_CAP_DIFFICULTY: "1",
	});
	const { cookie } = await login(server.origin, "admin", "object-search-pass");
	const browser = await chromium.launch();
	let releaseOld = () => {};
	const old = new Promise<void>((resolve) => {
		releaseOld = resolve;
	});
	const started = Promise.withResolvers<void>();
	try {
		const page = await browser.newPage();
		await page.context().addCookies([{ name: "FOSSANTIR_SESSION", value: cookie.slice(cookie.indexOf("=") + 1), url: server.origin }]);
		await page.route("**/api/v2/ontologies/fossantir/objectTypes?*", (route) => route.fulfill({ json: { data: [{ apiName: "people", displayName: "Person", primaryKey: "id", properties: {} }] } }));
		await page.route("**/api/v2/ontologies/fossantir/objects/people?pageSize=*", async (route) => {
			started.resolve();
			await old;
			await route.fulfill({ json: { data: [{ __apiName: "people", __primaryKey: "P1", name: "Person one" }] } }).catch(() => {});
		});
		await page.goto(`${server.origin}/workspace/dossier`);
		const search = page.getByRole("combobox", { name: "Find an object to see its profile and dossiers" });
		await search.fill("Person");
		await started.promise;
		await search.fill("");
		releaseOld();
		await page.waitForTimeout(100);
		expect(await page.getByRole("option", { name: /Person one/ }).count()).toBe(0);
		await search.fill("Person");
		await page.getByRole("option", { name: /Person one/ }).waitFor();
		await search.press("Escape");
		expect(await page.getByRole("option", { name: /Person one/ }).count()).toBe(0);
		expect(await search.inputValue()).toBe("Person");
		await page.getByRole("heading", { name: "Dossiers", exact: true }).click();
		await search.focus();
		await page.getByRole("option", { name: /Person one/ }).click();
		expect(new URL(page.url()).searchParams.get("object")).toBe("people/P1");
	} finally {
		releaseOld();
		await browser.close();
		await server.stop();
	}
}, 240_000);
