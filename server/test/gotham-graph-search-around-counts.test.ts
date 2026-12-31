import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { countLabel, countRelatedObjects } from "../../web/gotham/graph-search-around";
import { login, startServer } from "./auth-server";

const obj = (type: string, key: string) => ({ __apiName: type, __primaryKey: key }) as never;

test("related object counts skip objects already on the graph and flag further pages", async () => {
	const counts = await countRelatedObjects(
		[{ id: "org:1", obj: obj("org", "1") }],
		new Set(["person:2"]),
		{
			linkTypes: async () => [
				{ apiName: "staff", displayName: "Staff", objectTypeApiName: "person", cardinality: "MANY" },
				{ apiName: "events", displayName: "Events", objectTypeApiName: "event", cardinality: "MANY" },
			] as never,
			linkedPage: async (_type, _pk, link) => (link === "staff" ? { data: [obj("person", "1"), obj("person", "2"), obj("person", "3")] } : { data: [obj("event", "9")], nextPageToken: "more" }),
		},
	);
	expect(countLabel(counts.get("person"))).toBe("2");
	expect(countLabel(counts.get("event"))).toBe("1+");
	expect(countLabel(counts.get("missing"))).toBeUndefined();
});

test("the Search around destination list shows how many objects each type would add", async () => {
	const server = await startServer("fossantir_test_graph_search_counts", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	const browser = await chromium.launch();
	try {
		const { cookie } = await login(server.origin, "root", "root password 1");
		const context = await browser.newContext({ viewport: { width: 1400, height: 860 } });
		await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), url: server.origin }]);
		const page = await context.newPage();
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
		const flyout = page.locator(".bp6-popover-content").last();
		await flyout.getByRole("menuitem", { name: /^Inv people/ }).waitFor();
		await page.waitForFunction(() => /Inv people\s*\d/.test(document.querySelector(".bp6-popover-content:last-of-type")?.textContent ?? ""), undefined, { timeout: 20000 });
		const people = await flyout.getByRole("menuitem", { name: /^Inv people/ }).innerText();
		const expected = Number(people.match(/(\d+)\+?\s*$/)?.[1]);
		expect(expected).toBeGreaterThan(0);
		await flyout.getByRole("menuitem", { name: /^Inv people/ }).click();
		await page.waitForFunction(() => document.querySelectorAll('[data-node^="inv_people:"]').length > 0);
		await page.waitForTimeout(500);
		expect(await page.locator('[data-node^="inv_people:"]').count()).toBe(expected);
		await page.locator('[data-node="inv_organizations:O1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		const emptyRelations = page.locator(".bp6-popover-content").last().getByRole("menuitem", { name: /no linked object results/ });
		await emptyRelations.waitFor({ timeout: 20000 });
		expect(await emptyRelations.innerText()).toMatch(/^Show 1 relation with no linked object results/);
		expect(await page.locator(".bp6-popover-content").last().getByRole("menuitem", { name: /^Inv people/ }).count()).toBe(0);
		await emptyRelations.hover();
		const again = page.locator(".bp6-popover-content").last().getByRole("menuitem", { name: /^Inv people/ });
		await again.waitFor();
		expect(await again.innerText()).toMatch(/Inv people\s*0\s*$/);
	} finally {
		await browser.close();
		await server.stop();
	}
}, 400000);
