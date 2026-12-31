import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { isEventType } from "../../web/gotham/graph-search-around";

const root = new URL("../../", import.meta.url);

test("event types are the ones carrying a date or timestamp property", () => {
	expect(isEventType({ properties: { on: { dataType: { type: "date" } } } })).toBe(true);
	expect(isEventType({ properties: { at: { dataType: { type: "timestamp" } } } })).toBe(true);
	expect(isEventType({ properties: { name: { dataType: { type: "string" } } } })).toBe(false);
	expect(isEventType({ properties: {} })).toBe(false);
	expect(isEventType(undefined)).toBe(false);
});

test("search around splits destinations into Entities and Events", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const types = [
			{ apiName: "org", displayName: "Organization", pluralDisplayName: "Organizations", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
			{ apiName: "person", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
			{ apiName: "event", displayName: "Event", pluralDisplayName: "Events", primaryKey: "id", properties: { title: { dataType: { type: "string" } }, occurred: { dataType: { type: "date" } } } },
		];
		const objects: Record<string, Record<string, unknown>> = {
			"org/1": { __apiName: "org", __primaryKey: "1", __title: "Halden" },
			"person/9": { __apiName: "person", __primaryKey: "9", __title: "Ada" },
			"event/5": { __apiName: "event", __primaryKey: "5", __title: "Wire transfer", occurred: "2026-03-02" },
		};
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [
				{ apiName: "staff", displayName: "Staff", objectTypeApiName: "person", cardinality: "MANY" },
				{ apiName: "happenings", displayName: "Happenings", objectTypeApiName: "event", cardinality: "MANY" },
			] } });
			if (path.endsWith("/links/staff")) return route.fulfill({ json: { data: [objects["person/9"]] } });
			if (path.endsWith("/links/happenings")) return route.fulfill({ json: { data: [objects["event/5"]] } });
			const single = path.match(/objects\/(\w+)\/(\w+)$/);
			if (single && objects[`${single[1]}/${single[2]}`]) return route.fulfill({ json: objects[`${single[1]}/${single[2]}`] });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "org", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="org:1"]').waitFor();
		const openMenu = async () => {
			await page.locator('[data-node="org:1"] .gg-tile').click({ button: "right" });
			await page.getByRole("menuitem", { name: "Search around" }).hover();
		};
		await openMenu();
		const entities = page.locator(".bp6-popover-content").getByText("Entities", { exact: true });
		await entities.waitFor();
		const entityRows = entities.locator("xpath=ancestor::li[1]").locator(".bp6-popover-content .bp6-menu-item");
		await entities.hover();
		await entityRows.first().waitFor();
		await page.waitForFunction(() => document.body.textContent?.includes("People1"));
		expect((await entityRows.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim())).toEqual(["All objects", "People 1"]);
		const events = page.locator(".bp6-popover-content").getByText("Events", { exact: true }).first();
		await events.hover();
		const eventRows = events.locator("xpath=ancestor::li[1]").locator(".bp6-popover-content .bp6-menu-item");
		await eventRows.first().waitFor();
		await page.waitForFunction(() => document.body.textContent?.includes("Events1"));
		expect((await eventRows.allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim())).toEqual(["All objects", "Events 1"]);
		await eventRows.first().click();
		await page.locator('[data-node="event:5"]').waitFor();
		expect(await page.locator('[data-node="person:9"]').count()).toBe(0);
		await openMenu();
		const entities2 = page.locator(".bp6-popover-content").getByText("Entities", { exact: true });
		await entities2.waitFor();
		await entities2.hover();
		await entities2.locator("xpath=ancestor::li[1]").locator(".bp6-popover-content .bp6-menu-item").first().click();
		await page.locator('[data-node="person:9"]').waitFor();
		expect(await page.locator("[data-node]").count()).toBe(3);
	} finally {
		await browser.close();
	}
});
