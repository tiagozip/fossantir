import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { countPageSize } from "../../web/gotham/graph-search-around";
import { login, startServer } from "./auth-server";

test("activating Search around twice in one tick expands the selection once", async () => {
	const server = await startServer("fossantir_test_graph_search_twice", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	const browser = await chromium.launch();
	try {
		const { cookie } = await login(server.origin, "root", "root password 1");
		const context = await browser.newContext({ viewport: { width: 1400, height: 860 } });
		await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), url: server.origin }]);
		const page = await context.newPage();
		let expansions = 0;
		let armed = false;
		await page.route(`${server.origin}/**`, async (route) => {
			const { pathname, searchParams } = new URL(route.request().url());
			if (/\/objects\/[^/]+\/[^/]+\/links\//.test(pathname)) {
				const menuCount = searchParams.get("pageSize") === String(countPageSize);
				if (armed && !menuCount) expansions += 1;
				await new Promise((resolve) => setTimeout(resolve, 150));
			}
			return route.fallback();
		});
		await page.goto(`${server.origin}/workspace/graph`, { waitUntil: "networkidle" });
		await page.getByPlaceholder("Find artifacts, objects and links…").fill('"Halden Maritime Logistics"');
		const results = page.getByRole("group", { name: "Select objects to import" }).getByRole("button");
		await results.first().waitFor({ timeout: 90000 });
		await results.first().click();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="inv_organizations:O1"]').waitFor();
		await page.locator('[data-node="inv_organizations:O1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		const all = page.getByRole("menuitem", { name: "All objects" });
		await all.waitFor();
		await page.waitForTimeout(1500);
		armed = true;
		await all.evaluate((element) => {
			(element as HTMLElement).click();
			(element as HTMLElement).click();
		});
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length > 1);
		await page.waitForTimeout(1200);
		armed = false;
		const firstRound = expansions;
		expect(firstRound).toBeGreaterThan(0);
		const ids = await page.locator("[data-node]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node") ?? ""));
		expect(new Set(ids).size).toBe(ids.length);
		await page.locator('[data-node="inv_organizations:O1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		const again = page.getByRole("menuitem", { name: "All objects" });
		await again.waitFor();
		await page.waitForTimeout(1500);
		armed = true;
		await again.click();
		const deadline = Date.now() + 60_000;
		while (expansions - firstRound < firstRound && Date.now() < deadline) await page.waitForTimeout(100);
		await page.waitForTimeout(1200);
		expect(expansions - firstRound).toBeGreaterThan(0);
		expect(firstRound).toBe(expansions - firstRound);
	} finally {
		await browser.close();
		await server.stop();
	}
}, 400000);
