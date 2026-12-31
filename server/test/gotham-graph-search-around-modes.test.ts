import { expect, test } from "bun:test";
import { chromium } from "playwright";
import type { LinkType, Obj } from "../../web/gotham/api";
import { objectId, searchRelatedObjects, shortestPath } from "../../web/gotham/graph-search-around";

const root = new URL("../../", import.meta.url);
const link = (apiName: string, objectTypeApiName: string): LinkType => ({ apiName, displayName: apiName, objectTypeApiName, cardinality: "MANY" });
const node = (type: string, key: string): Obj => ({ __apiName: type, __primaryKey: key });
const source = (type: string, key: string) => ({ id: objectId(node(type, key)), obj: node(type, key) });

const chain: Record<string, string[]> = { "N:a": ["N:b", "N:x"], "N:b": ["N:c"], "N:c": ["N:d"], "N:x": [], "N:d": [] };
const chainApi = {
	linkTypes: async () => [link("next", "N")],
	linkedObjects: async (type: string, pk: string) => (chain[`${type}:${pk}`] ?? []).map((id) => node("N", id.split(":")[1])),
};

test("links to objects on the graph adds only edges to objects already shown", async () => {
	const known = new Set(["N:a", "N:c", "N:b"]);
	const result = await searchRelatedObjects([source("N", "a")], undefined, chainApi, known);
	expect(result.objects.map(objectId)).toEqual(["N:b"]);
	expect(result.connections.map((edge) => [edge.from, edge.to])).toEqual([["N:a", "N:b"]]);
});

test("shortest path returns only the objects and links between two nodes", async () => {
	const path = await shortestPath(source("N", "a"), source("N", "d"), chainApi);
	expect(path.objects.map(objectId)).toEqual(["N:b", "N:c", "N:d"]);
	expect(path.connections.map((edge) => [edge.from, edge.to])).toEqual([["N:a", "N:b"], ["N:b", "N:c"], ["N:c", "N:d"]]);
	const none = await shortestPath(source("N", "a"), source("N", "x2"), chainApi);
	expect(none.objects).toEqual([]);
	const limited = await shortestPath(source("N", "a"), source("N", "d"), chainApi, 2);
	expect(limited.connections).toEqual([]);
});

test("empty canvas offers Add objects, and the menu disables Shortest path unless two are selected", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const objects: Record<string, Obj> = {
			"1": { __apiName: "City", __primaryKey: "1", name: "A" },
			"2": { __apiName: "City", __primaryKey: "2", name: "B" },
			"3": { __apiName: "City", __primaryKey: "3", name: "C" },
		};
		const linksOut: Record<string, string[]> = { "1": ["2"], "2": ["3"], "3": [] };
		await page.route("http://localhost:8907/**", (route) => {
			const url = new URL(route.request().url());
			const path = url.pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><body class="bp6-dark"><div id="root"></div></body></html>' });
			const links = path.match(/objects\/City\/(\d)\/links\/near$/);
			if (links) return route.fulfill({ json: { data: linksOut[links[1]].map((key) => objects[key]) } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "near", displayName: "Near", objectTypeApiName: "City", cardinality: "MANY" }] } });
			const single = path.match(/objects\/City\/(\d)$/);
			if (single) return route.fulfill({ json: objects[single[1]] });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const add = page.getByRole("button", { name: "Add objects" });
		await add.waitFor();
		await add.click();
		expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Find objects to add");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }, { type: "City", pk: "3" }])));
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.locator('[data-node="City:3"]').waitFor();
		expect(await add.count()).toBe(0);
		await page.locator('[data-node="City:1"] .gg-tile').click({ button: "right" });
		await page.getByText("Search around", { exact: true }).hover();
		const shortest = page.getByRole("menuitem", { name: /Shortest path/ });
		await shortest.waitFor();
		expect(await shortest.getAttribute("aria-disabled")).toBe("true");
		await page.keyboard.press("Escape");
		await page.locator('[data-node="City:3"] .gg-tile').click({ modifiers: ["Shift"] });
		await page.locator('[data-node="City:3"] .gg-tile').click({ button: "right" });
		await page.getByText("Search around", { exact: true }).hover();
		expect(await page.getByRole("menuitem", { name: /Shortest path/ }).getAttribute("aria-disabled")).not.toBe("true");
		expect(await page.getByRole("menuitem", { name: /Links to objects on graph/ }).count()).toBe(1);
		await page.getByRole("menuitem", { name: /Shortest path/ }).click();
		await page.locator('[data-node="City:2"]').waitFor();
		expect(await page.locator("[data-node]").count()).toBe(3);
		await page.getByPlaceholder("Find artifacts, objects and links…").focus();
		await page.keyboard.press("Control+Shift+S");
		await page.waitForTimeout(150);
		expect(await page.locator("[data-node]").count()).toBe(3);
		await page.locator(".gg-canvas").click({ position: { x: 5, y: 5 } });
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Delete");
		await page.waitForFunction(() => !document.querySelector("[data-node]"), undefined, { timeout: 20000 }).catch(() => undefined);
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.reload();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const first = page.locator('[data-node="City:1"]');
		await first.waitFor();
		await first.focus();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Control+Shift+S");
		await page.locator('[data-node="City:2"]').waitFor();
		expect(await page.locator("[data-node]").count()).toBe(2);
	} finally {
		await browser.close();
	}
});
