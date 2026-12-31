import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { createSavedSelection, nextSavedSelectionColor, savedSelectionPalette, selectionBorderColors, selectionBorderSegments, withMembersAdded, withMembersRemoved } from "../../web/gotham/graph-saved-selections";
import { login, startServer } from "./auth-server";

test("a saved selection takes the next free color and a unique default name", () => {
	const first = createSavedSelection([], ["a", "b", "a"]);
	expect(first.name).toBe("Selection 1");
	expect(first.color).toBe(savedSelectionPalette[0]);
	expect(first.ids).toEqual(["a", "b"]);
	const second = createSavedSelection([first], ["c"]);
	expect(second.name).toBe("Selection 2");
	expect(second.color).toBe(savedSelectionPalette[1]);
	expect(second.id).not.toBe(first.id);
	const renamed = { ...second, name: "Selection 3" };
	expect(createSavedSelection([first, renamed], ["d"]).name).toBe("Selection 4");
	expect(nextSavedSelectionColor([{ ...first, color: savedSelectionPalette[1] }])).toBe(savedSelectionPalette[0]);
});

test("members are added and removed without duplicates", () => {
	const group = createSavedSelection([], ["a"]);
	expect(withMembersAdded(group, ["a", "b"]).ids).toEqual(["a", "b"]);
	expect(withMembersRemoved(withMembersAdded(group, ["b", "c"]), ["a", "c"]).ids).toEqual(["b"]);
});

test("an object shows the colors of at most the first three saved selections it belongs to", () => {
	const groups = savedSelectionPalette.slice(0, 4).map((color, index) => ({ id: `s${index}`, name: `Selection ${index}`, color, ids: ["node"] }));
	expect(selectionBorderColors(groups, new Set(), "node")).toEqual(savedSelectionPalette.slice(0, 3));
	expect(selectionBorderColors(groups, new Set(["s0"]), "node")).toEqual([savedSelectionPalette[1], savedSelectionPalette[2], savedSelectionPalette[3]]);
	expect(selectionBorderColors(groups, new Set(), "other")).toEqual([]);
});

test("border segments split the perimeter evenly between the colors", () => {
	expect(selectionBorderSegments([], 100)).toEqual([]);
	expect(selectionBorderSegments(["#a"], 100)).toEqual([{ color: "#a", dash: "100 0", offset: 0 }]);
	const two = selectionBorderSegments(["#a", "#b"], 100);
	expect(two.map((segment) => segment.dash)).toEqual(["50 50", "50 50"]);
	expect(two.map((segment) => segment.offset)).toEqual([0, -50]);
});

test("saved selections name, color and members survive a save and reopen", async () => {
	const server = await startServer("fossantir_test_graph_saved_selections", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham", FOSSANTIR_DEMO_DATA: "1" });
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
		const org = page.locator('[data-node="inv_organizations:O1"]');
		await org.waitFor();
		await org.locator(".gg-tile").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "All linked objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length > 3, undefined, { timeout: 60000 });
		const ids = await page.locator("[data-node]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node") ?? ""));
		const person = ids.find((id) => id.startsWith("inv_people:"));
		if (!person) throw new Error("Search around added no people");

		await org.locator(".gg-tile").click();
		await org.locator(".gg-tile").click({ button: "right" });
		await page.getByRole("menuitem", { name: "Select on graph" }).hover();
		await page.getByRole("menuitem", { name: "Save objects in current selection" }).click();
		await page.getByRole("button", { name: "Select Selection 1" }).waitFor();
		expect(await org.locator("[data-selection-border]").count()).toBe(1);
		expect(await page.locator('[data-node] [data-selection-border]').count()).toBe(1);

		await page.locator(`[data-node="${person}"] .gg-tile`).click();
		await page.locator(`[data-node="${person}"] .gg-tile`).click({ button: "right" });
		await page.getByRole("menuitem", { name: "Select on graph" }).hover();
		await page.getByRole("menuitem", { name: "Save objects in current selection" }).click();
		await page.getByRole("button", { name: "Select Selection 2" }).waitFor();
		expect(await page.locator(".gg-saved-selection-row").count()).toBe(2);
		const colors = await page.locator("[data-selection-border]").evaluateAll((borders) => borders.map((border) => border.getAttribute("data-selection-border")));
		expect(new Set(colors).size).toBe(2);

		await org.locator(".gg-tile").click();
		await page.getByRole("button", { name: "Selection 2 options" }).click();
		await page.getByRole("menuitem", { name: "Add selected objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll('[data-node="inv_organizations:O1"] [data-selection-border]').length === 2, undefined, { timeout: 20000 });
		await page.getByRole("button", { name: "Select Selection 2" }).click();
		await page.waitForFunction(() => document.querySelectorAll('[data-node][aria-pressed="true"]').length === 2, undefined, { timeout: 20000 });

		await page.locator(".gg-saved-selection-row").last().getByRole("button", { name: "Hide border" }).click();
		await page.waitForFunction(() => document.querySelectorAll('[data-node="inv_organizations:O1"] [data-selection-border]').length === 1, undefined, { timeout: 20000 });

		await page.locator(".gg-saved-selection-row").first().locator(".bp6-editable-text-content").click();
		await page.keyboard.press("Control+a");
		await page.keyboard.type("Harbor ring");
		await page.keyboard.press("Enter");
		await page.getByRole("button", { name: "Select Harbor ring" }).waitFor();

		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.getByRole("menuitem", { name: /Untitled graph/ }).waitFor({ timeout: 30000 });
		const stored = (await fetch(`${server.origin}/gotham/api/v1/graphs`, { headers: { cookie } }).then((response) => response.json())) as { data: { savedSelections?: { name: string; color: string; ids: string[] }[] }[] };
		const groups = stored.data[0]?.savedSelections ?? [];
		expect(groups.map((group) => group.name)).toEqual(["Harbor ring", "Selection 2"]);
		expect(groups[0].ids).toEqual(["inv_organizations:O1"]);
		expect(groups[1].ids.sort()).toEqual([person, "inv_organizations:O1"].sort());
		expect(groups[0].color).not.toBe(groups[1].color);

		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gg-saved-selection-row").length === 0, undefined, { timeout: 20000 });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.getByRole("menuitem", { name: /Untitled graph/ }).click();
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Layers" }).click();
		await page.getByRole("button", { name: "Select Harbor ring" }).waitFor({ timeout: 60000 });
		expect(await page.locator(".gg-saved-selection-row").count()).toBe(2);
		await page.waitForFunction(() => document.querySelectorAll('[data-node="inv_organizations:O1"] [data-selection-border]').length === 2, undefined, { timeout: 20000 });

		await page.getByRole("button", { name: "Harbor ring options" }).click();
		await page.getByRole("menuitem", { name: "Delete" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gg-saved-selection-row").length === 1, undefined, { timeout: 20000 });
		expect(await page.locator('[data-node="inv_organizations:O1"] [data-selection-border]').count()).toBe(1);
	} finally {
		await browser.close();
		await server.stop();
	}
}, 400000);
