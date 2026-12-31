import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium } from "playwright";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

beforeAll(async () => {
	server = await startServer("fossantir_test_graph_e2e_workflow", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 240_000);

afterAll(async () => {
	await server?.stop();
});

test("the guide workflow runs against the real server: search, import, search around, drill down, save and reopen", async () => {
	const browser = await chromium.launch();
	try {
		const context = await browser.newContext({ viewport: { width: 1400, height: 860 } });
		await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), url: server.origin }]);
		const page = await context.newPage();
		await page.goto(`${server.origin}/workspace/graph`, { waitUntil: "networkidle" });
		const finder = page.getByPlaceholder("Find artifacts, objects and links…");
		await finder.fill('"Halden Maritime Logistics"');
		const results = page.getByRole("group", { name: "Select objects to import" });
		await results.getByRole("button").first().waitFor();
		expect(await results.getByRole("button").count()).toBe(1);
		await results.getByRole("button").first().click();
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="inv_organizations:O1"]').waitFor();
		await page.locator('[data-node="inv_organizations:O1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		await page.getByRole("menuitem", { name: "All objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length > 1);
		const ids = await page.locator("[data-node]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node") ?? ""));
		expect(ids.some((id) => id.startsWith("inv_people:"))).toBe(true);
		expect(ids.some((id) => id.startsWith("inv_events:"))).toBe(true);
		const canvas = await page.locator(".gg-canvas").boundingBox();
		if (!canvas) throw new Error("No canvas");
		await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height - 12);
		await page.keyboard.press("Control+a");
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(ids.length);
		await page.locator(".gg-rows").first().locator(".gg-row").filter({ hasText: "Person" }).click();
		const people = ids.filter((id) => id.startsWith("inv_people:")).length;
		expect(await page.locator('[data-node][aria-pressed="true"]').count()).toBe(people);
		await page.getByRole("button", { name: "Drill down into selection" }).click();
		await page.getByRole("button", { name: "Reset histogram" }).waitFor();
		expect(await page.locator("[data-node]").count()).toBe(ids.length);
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.getByRole("menuitem", { name: /Untitled graph/ }).waitFor();
		const saved = await fetch(`${server.origin}/gotham/api/v1/graphs`, { headers: { cookie } }).then((r) => r.json()) as { data: { id: string; nodes: unknown[] }[] };
		expect(saved.data).toHaveLength(1);
		expect(saved.data[0].nodes).toHaveLength(ids.length);
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.getByRole("menuitem", { name: /Untitled graph/ }).click();
		await page.locator('[data-node="inv_organizations:O1"]').waitFor();
		expect(await page.locator("[data-node]").count()).toBe(ids.length);
		const popup = context.waitForEvent("page");
		await page.locator('[data-node="inv_organizations:O1"] .gg-tile').dblclick();
		expect(new URL((await popup).url()).search).toBe("?object=inv_organizations%2FO1");
	} finally {
		await browser.close();
	}
}, 240_000);
