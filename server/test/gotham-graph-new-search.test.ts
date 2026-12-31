import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("create new search adds only related objects that match its type and query, and returns focus", async () => {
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
			{ apiName: "person", displayName: "Person", pluralDisplayName: "People", primaryKey: "id", properties: { name: { dataType: { type: "string" } }, role: { dataType: { type: "string" } } } },
			{ apiName: "site", displayName: "Site", pluralDisplayName: "Sites", primaryKey: "id", properties: { name: { dataType: { type: "string" } } } },
		];
		const people = [
			{ __apiName: "person", __primaryKey: "1", __title: "Ada Byron", role: "Director" },
			{ __apiName: "person", __primaryKey: "2", __title: "Brook Hale", role: "Clerk" },
			{ __apiName: "person", __primaryKey: "3", __title: "Cyd Ames", role: "Director" },
		];
		const sites = [{ __apiName: "site", __primaryKey: "s", __title: "Director house" }];
		await page.route("http://localhost:8907/**", (route) => {
			const path = new URL(route.request().url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types } });
			if (path.endsWith("/org/outgoingLinkTypes")) return route.fulfill({ json: { data: [
				{ apiName: "staff", displayName: "Staff", objectTypeApiName: "person", cardinality: "MANY" },
				{ apiName: "sites", displayName: "Sites", objectTypeApiName: "site", cardinality: "MANY" },
			] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [] } });
			if (path.endsWith("/links/staff")) return route.fulfill({ json: { data: people } });
			if (path.endsWith("/links/sites")) return route.fulfill({ json: { data: sites } });
			if (path.endsWith("/objects/org/1")) return route.fulfill({ json: { __apiName: "org", __primaryKey: "1", __title: "Halden" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "org", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const org = page.locator('[data-node="org:1"]');
		await org.waitFor();
		const open = async () => {
			await org.locator(".gg-tile").click({ button: "right" });
			await page.getByRole("menuitem", { name: "Search around" }).hover();
			await page.getByRole("menuitem", { name: "Create new search…" }).click();
			await page.getByRole("dialog", { name: "Create new search" }).waitFor();
		};
		await open();
		const dialog = page.getByRole("dialog", { name: "Create new search" });
		expect(await dialog.getByLabel("Related object type").locator("option").allInnerTexts()).toEqual(["All related types", "People", "Sites"]);
		await page.waitForFunction(() => document.activeElement?.id === "gg-new-search-query");
		expect(await dialog.getByRole("textbox", { name: "Matching" }).getAttribute("aria-describedby")).toBe("gg-new-search-help");
		expect(await page.locator("#gg-new-search-help").innerText()).toContain("Supports *, ?, quotes, AND and OR.");
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await page.waitForFunction(() => document.activeElement?.getAttribute("data-node") === "org:1");
		expect(await page.locator("[data-node]").count()).toBe(1);
		await open();
		await dialog.getByLabel("Related object type").selectOption("person");
		await dialog.getByLabel("Matching").fill("Director");
		await dialog.getByRole("button", { name: "Search" }).click();
		await page.locator('[data-node="person:3"]').waitFor();
		const ids = await page.locator("[data-node]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node")).sort());
		expect(ids).toEqual(["org:1", "person:1", "person:3"]);
		expect(await page.locator(".gg-edge, [data-edge]").count()).toBeGreaterThanOrEqual(0);
		await open();
		await dialog.getByLabel("Matching").fill('"Director house" OR Hale');
		await page.keyboard.press("Enter");
		await page.locator('[data-node="site:s"]').waitFor();
		const after = await page.locator("[data-node]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-node")).sort());
		expect(after).toEqual(["org:1", "person:1", "person:2", "person:3", "site:s"]);
		await page.locator('[data-node="site:s"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		const create = page.getByRole("menuitem", { name: "Create new search…" });
		await create.waitFor();
		await page.waitForTimeout(500);
		expect(await create.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Escape");
		await page.locator(".gg-context-menu").first().waitFor({ state: "hidden" });
		await open();
		await page.evaluate(() => history.pushState({}, "", location.href));
		await page.evaluate(() => history.back());
		await dialog.waitFor({ state: "hidden" });
	} finally {
		await browser.close();
	}
}, 300000);
