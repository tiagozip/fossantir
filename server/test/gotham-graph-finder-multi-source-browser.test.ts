import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("Finder searches saved artifacts and ontology link instances, imports and drags without duplicates", async () => {
	const built = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await built.outputs.find((output) => output.path.endsWith(".js"))?.text();
	const own = await built.outputs.find((output) => output.path.endsWith(".css"))?.text();
	if (!js || !own) throw new Error("Missing graph bundle");
	const css = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1143, height: 691 } });
		const types = [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }];
		const a = { __apiName: "City", __primaryKey: "a", __title: "Boston" };
		const b = { __apiName: "City", __primaryKey: "b", __title: "Brighton" };
		const edge = { id: "City:a|City:b|connectedTo", from: "City:a", to: "City:b", label: "Connected to" };
		const graph = { id: "graph-1", title: "Boston network", nodes: [{ type: "City", pk: "a" }, { type: "City", pk: "b" }], edges: [edge] };
		await page.route("http://localhost:8907/**", async (route) => {
			const url = new URL(route.request().url());
			const path = url.pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/compass/api/search") return route.fulfill({ json: [{ result: { rid: "graph-1", type: "otgraph-otgraph", name: "Boston network" } }] });
			if (path === "/gotham/api/v1/graphs/graph-1") return route.fulfill({ json: graph });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: types } });
			if (path.endsWith("/outgoingLinkTypes")) return route.fulfill({ json: { data: [{ apiName: "connectedTo", displayName: "Connected to", objectTypeApiName: "City", cardinality: "MANY" }] } });
			if (path.endsWith("/objects/City/a/links/connectedTo")) return route.fulfill({ json: { data: [b] } });
			if (path.endsWith("/objects/City/b/links/connectedTo")) return route.fulfill({ json: { data: [] } });
			if (path.endsWith("/objects/City/a")) return route.fulfill({ json: a });
			if (path.endsWith("/objects/City/b")) return route.fulfill({ json: b });
			if (path.endsWith("/objects/City")) return route.fulfill({ json: { data: [a, b] } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.addStyleTag({ content: `${css}\n${own}` });
		await page.addScriptTag({ content: js });
		const input = page.getByPlaceholder("Find artifacts, objects and links…");
		await input.fill("Boston");
		const rows = page.getByRole("group", { name: "Select objects to import" });
		await rows.getByRole("button", { name: /Boston — Connected to — Brighton/ }).waitFor();
		expect(await rows.getByRole("button").count()).toBe(3);
		expect(await rows.innerText()).toContain("City → City · Link");
		await rows.getByRole("button", { name: /Boston network/ }).click();
		expect(await page.getByRole("region", { name: "Finder preview" }).innerText()).toContain("2 linked objects · 1 links");
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.locator('[data-node="City:a"]').waitFor();
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.locator(".gg-edge").count()).toBe(1);
		await input.fill("Connected");
		const linkType = rows.getByRole("button", { name: /Connected to.*Link type/ });
		await linkType.waitFor();
		await linkType.click();
		expect(await page.getByRole("button", { name: "Import", exact: true }).isDisabled()).toBe(true);
		expect(await linkType.getAttribute("draggable")).toBe("false");
		const relation = rows.getByRole("button", { name: /Boston — Connected to — Brighton/ });
		await relation.waitFor();
		await relation.click();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.locator(".gg-edge").count()).toBe(1);
		await input.fill("Boston");
		await rows.getByRole("button", { name: /Boston network/ }).dragTo(page.locator(".gg-canvas"), { targetPosition: { x: 400, y: 300 } });
		expect(await page.locator("[data-node]").count()).toBe(2);
		expect(await page.locator(".gg-edge").count()).toBe(1);
		const errors: string[] = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await page.evaluate(() => {
			const canvas = document.querySelector(".gg-canvas");
			const data = new DataTransfer();
			data.setData("text/uri-list", "http://localhost:8907/workspace/dossier?object=City%2Fa");
			canvas?.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }));
		});
		expect(errors).toEqual([]);
	} finally {
		await browser.close();
	}
}, 240_000);
