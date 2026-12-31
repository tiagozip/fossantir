import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("select on graph lists linked objects by type and by link label", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", pluralDisplayName: "Cities", primaryKey: "id", properties: {} }, { apiName: "Country", displayName: "Country", pluralDisplayName: "Countries", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/outgoingLinkTypes")) {
				const type = path.includes("/City/") ? "City" : "Country";
				return route.fulfill({ json: { data: type === "City" ? [{ apiName: "near", displayName: "Near", objectTypeApiName: "City", cardinality: "MANY" }, { apiName: "in", displayName: "In", objectTypeApiName: "Country", cardinality: "MANY" }] : [] } });
			}
			if (path.endsWith("/links/near")) return route.fulfill({ json: { data: [{ __apiName: "City", __primaryKey: "2", __title: "City 2" }] } });
			if (path.endsWith("/links/in")) return route.fulfill({ json: { data: [{ __apiName: "Country", __primaryKey: "9", __title: "Country 9" }] } });
			const match = path.match(/\/objects\/(City|Country)\/(\w+)$/);
			if (match) return route.fulfill({ json: { __apiName: match[1], __primaryKey: match[2], __title: `${match[1]} ${match[2]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.locator('[data-node="City:1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		await page.getByRole("menuitem", { name: "All objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length > 1);
		await page.locator('[data-node="City:1"]').click();
		await page.locator('[data-node="City:1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Select on graph" }).hover();
		const selectMenu = page.locator(".bp6-popover-content").last();
		expect((await selectMenu.getByRole("menuitem", { name: /^All/ }).first().innerText()).replace(/\s+/g, " ")).toBe("All Ctrl+A");
		expect((await selectMenu.getByRole("menuitem", { name: /^Neighbors/ }).innerText()).replace(/\s+/g, " ")).toBe("Neighbors Shift+L");
		await page.getByRole("menuitem", { name: "Linked objects by type" }).hover();
		await page.getByRole("menuitem", { name: "City (1)" }).click();
		expect(await page.locator('[data-node][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.getAttribute("data-node")))).toEqual(["City:2"]);
		await page.locator('[data-node="City:1"]').click();
		await page.locator('[data-node="City:1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Select on graph" }).hover();
		await page.getByRole("menuitem", { name: "Follow link" }).hover();
		await page.getByRole("menuitem", { name: "In (1)" }).click();
		expect(await page.locator('[data-node][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.getAttribute("data-node")))).toEqual(["Country:9"]);
	} finally {
		await browser.close();
	}
});
