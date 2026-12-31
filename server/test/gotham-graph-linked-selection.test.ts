import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { linkedByLabel, linkedByType, linkedSelection } from "../../web/gotham/graph-linked";

test("linkedSelection replaces with neighbors or expands to include them", () => {
	const edges = [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }];
	const visible = new Set(["a", "b", "c", "d"]);
	expect(linkedSelection(new Set(["b"]), edges, visible, false)).toEqual(new Set(["a", "c"]));
	expect(linkedSelection(new Set(["b"]), edges, visible, true)).toEqual(new Set(["b", "a", "c"]));
	expect(linkedSelection(new Set(["a", "c"]), edges, visible, false)).toEqual(new Set(["b", "d"]));
	const hidden = new Set(["a", "b"]);
	expect(linkedSelection(new Set(["b"]), edges, hidden, false)).toEqual(new Set(["a"]));
});

test("linked objects group by type and by link label", () => {
	const edges = [
		{ from: "City:1", to: "Country:9", label: "In" },
		{ from: "City:1", to: "City:2", label: "Near" },
		{ from: "City:3", to: "City:1", label: "Near" },
		{ from: "City:2", to: "Country:9", label: "In" },
	];
	const visible = new Set(["City:1", "City:2", "City:3", "Country:9"]);
	const typeOf = (id: string) => id.split(":")[0];
	expect(linkedByType(new Set(["City:1"]), edges, visible, typeOf)).toEqual([
		{ type: "City", ids: new Set(["City:2", "City:3"]) },
		{ type: "Country", ids: new Set(["Country:9"]) },
	]);
	expect(linkedByLabel(new Set(["City:1"]), edges, visible)).toEqual([
		{ label: "In", ids: new Set(["Country:9"]) },
		{ label: "Near", ids: new Set(["City:2", "City:3"]) },
	]);
	expect(linkedByType(new Set(["City:1"]), edges, new Set(["City:1", "City:2"]), typeOf)).toEqual([{ type: "City", ids: new Set(["City:2"]) }]);
	expect(linkedByLabel(new Set(), edges, visible)).toEqual([]);
});

const root = new URL("../../", import.meta.url);

test("L selects linked objects and Shift+L expands the selection to them", async () => {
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
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", pluralDisplayName: "Cities", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "near", displayName: "Near", objectTypeApiName: "City", cardinality: "MANY" }] } });
			const linked = path.match(/\/objects\/City\/(\d)\/links\/near$/);
			if (linked) return route.fulfill({ json: { data: linked[1] === "1" ? [{ __apiName: "City", __primaryKey: "2", __title: "City 2" }] : linked[1] === "2" ? [{ __apiName: "City", __primaryKey: "3", __title: "City 3" }] : [] } });
			const match = path.match(/\/objects\/City\/(\d)$/);
			if (match) return route.fulfill({ json: { __apiName: "City", __primaryKey: match[1], __title: `City ${match[1]}` } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify(["1", "2", "3"].map((pk) => ({ type: "City", pk })))));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:3"]').waitFor();
		await page.locator('[data-node="City:1"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		await page.getByRole("menuitem", { name: "All objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gg-edge").length > 0);
		await page.locator('[data-node="City:2"] .gg-tile').click({ button: "right" });
		await page.getByRole("menuitem", { name: "Search around" }).hover();
		await page.getByRole("menuitem", { name: "Entities" }).hover();
		await page.getByRole("menuitem", { name: "All objects" }).click();
		await page.waitForFunction(() => document.querySelectorAll(".gg-edge").length > 1);
		await page.locator('[data-node="City:1"]').click();
		await page.keyboard.press("l");
		expect(await page.locator('[data-node][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.getAttribute("data-node")))).toEqual(["City:2"]);
		await page.keyboard.press("l");
		expect(await page.locator('[data-node][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.getAttribute("data-node")).sort())).toEqual(["City:1", "City:3"]);
		await page.locator('[data-node="City:2"]').click({ modifiers: ["Control"] });
		await page.locator('[data-node="City:1"]').click({ modifiers: ["Control"] });
		await page.locator('[data-node="City:3"]').click({ modifiers: ["Control"] });
		expect(await page.locator('[data-node][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.getAttribute("data-node")))).toEqual(["City:2"]);
		await page.locator('[data-node="City:2"]').click({ modifiers: ["Control"] });
		await page.locator('[data-node="City:1"]').click();
		await page.keyboard.press("Shift+l");
		expect(await page.locator('[data-node][aria-pressed="true"]').evaluateAll((all) => all.map((node) => node.getAttribute("data-node")).sort())).toEqual(["City:1", "City:2"]);
	} finally {
		await browser.close();
	}
});
