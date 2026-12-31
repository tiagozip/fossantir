import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let userCookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_source_creation_browser", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "source-creation-browser-pass",
	});
	const admin = (await login(server.origin, "admin", "source-creation-browser-pass")).cookie;
	const created = await fetch(`${server.origin}/fossantir/api/admin/users`, {
		method: "POST",
		headers: { cookie: admin, origin: server.origin, "content-type": "application/json" },
		body: JSON.stringify({ username: "plain", password: "plain-user-pass-123", isAdmin: false }),
	});
	expect(created.ok).toBe(true);
	userCookie = (await login(server.origin, "plain", "plain-user-pass-123")).cookie;
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("a normal user with the default setting can create sources from the import dialog", async () => {
	const browser = await chromium.launch({ headless: true });
	try {
		const context = await browser.newContext();
		await context.addCookies([{ name: "FOSSANTIR_SESSION", value: userCookie.slice("FOSSANTIR_SESSION=".length), url: server.origin }]);
		const page = await context.newPage();
		const bodies: string[] = [];
		await page.route(/SearchPanelQuery/, async (route) => {
			const response = await route.fetch();
			const text = await response.text();
			bodies.push(text);
			await route.fulfill({ response, body: text });
		});
		await page.goto(`${server.origin}/workspace/builder`);
		await page.getByText("New pipeline").first().click();
		await page.getByText("Select location").first().click();
		await page.getByText("Save", { exact: true }).first().click();
		await page.getByText("Create pipeline").last().click();
		await page.getByText("Add data to Foundry").first().click();
		const search = page.getByPlaceholder("Search connector name or connector type");
		await search.waitFor();
		await search.fill("Postgres");
		await page.getByText("No connectors found").first().waitFor();
		expect(bodies.length).toBeGreaterThan(0);
		for (const body of bodies) expect(body).toContain('"canCreateMagritteSourceV2":true');
		expect(await page.getByText("You do not have permission to create sources.").count()).toBe(0);
	} finally {
		await browser.close();
	}
}, 240_000);
