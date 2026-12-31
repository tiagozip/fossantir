import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

test("leaving a saved graph with browser back stops Save from overwriting that file", async () => {
	const server = await startServer("fossantir_test_graph_back_detach", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	const browser = await chromium.launch();
	try {
		const { cookie } = await login(server.origin, "root", "root password 1");
		const context = await browser.newContext({ viewport: { width: 1400, height: 860 } });
		await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), url: server.origin }]);
		const page = await context.newPage();
		const writes: string[] = [];
		page.on("request", (request) => {
			if (request.url().includes("/gotham/api/v1/graphs") && request.method() !== "GET") writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
		});
		await page.goto(`${server.origin}/workspace/graph`, { waitUntil: "networkidle" });
		await page.getByPlaceholder("Find artifacts, objects and links…").fill('"Halden Maritime Logistics"');
		const results = page.getByRole("group", { name: "Select objects to import" }).getByRole("button");
		await results.first().waitFor({ timeout: 30000 });
		await results.first().click();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="inv_organizations:O1"]').waitFor();
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Graphs" }).click();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.waitForFunction(() => new URLSearchParams(location.search).has("graph"));
		const rid = new URL(page.url()).searchParams.get("graph") ?? "";
		expect(rid).not.toBe("");
		expect(writes).toEqual(["POST /gotham/api/v1/graphs"]);

		writes.length = 0;
		await page.evaluate(() => {
			history.pushState(null, "", "/workspace/graph");
			dispatchEvent(new PopStateEvent("popstate"));
		});
		await page.waitForFunction(() => !new URLSearchParams(location.search).has("graph"));
		expect(await page.locator("[data-node]").count()).toBeGreaterThan(0);
		await page.getByRole("button", { name: "History", exact: true }).click();
		await page.getByText("Left the saved graph", { exact: false }).first().waitFor({ timeout: 10000 });
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Graphs" }).click();

		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.waitForFunction(() => new URLSearchParams(location.search).has("graph"));
		await page.waitForTimeout(600);
		expect(writes).toEqual(["POST /gotham/api/v1/graphs"]);
		expect(writes.some((write) => write.includes(rid))).toBe(false);
		expect(new URL(page.url()).searchParams.get("graph")).not.toBe(rid);
	} finally {
		await browser.close();
		await server.stop();
	}
}, 240_000);
