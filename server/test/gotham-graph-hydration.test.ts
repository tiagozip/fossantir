import { expect, test } from "bun:test";
import { chromium } from "playwright";
import { expect as expectPage } from "playwright/test";

const root = new URL("../../", import.meta.url);

test("a partially unavailable saved graph cannot be written back with missing nodes", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		let fail = true;
		let writes = 0;
		let dropReads = 0;
		const pendingObject = Promise.withResolvers<void>();
		const droppedObject = { __apiName: "City", __primaryKey: "3", __title: "Boise" };
		const graph = { id: "saved", title: "Two cities", nodes: [{ type: "City", pk: "1", x: 0, y: 0 }, { type: "City", pk: "2", x: 100, y: 0 }] };
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [graph] } });
			if (path.endsWith("/graphs/saved")) {
				if (request.method() === "PUT") writes++;
				return route.fulfill({ json: graph });
			}
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objects/City/2")) {
				if (fail) {
					await pendingObject.promise;
					return route.fulfill({ status: 503, json: {} });
				}
				return route.fulfill({ json: { __apiName: "City", __primaryKey: "2", __title: "Boulder" } });
			}
			if (path.endsWith("/objects/City/3")) {
				dropReads++;
				return route.fulfill({ json: droppedObject });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph?graph=saved");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		const finder = page.getByLabel("Find objects to add");
		const dropObject = () => page.getByRole("application", { name: "Graph canvas" }).evaluate((canvas) => {
			const dataTransfer = new DataTransfer();
			dataTransfer.setData("text/uri-list", `${location.origin}/workspace/browser?object=City/3`);
			const event = new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true });
			canvas.dispatchEvent(event);
			return event.defaultPrevented;
		});
		try {
			await page.getByText("Loading graph…").waitFor();
			expect(await dropObject()).toBe(true);
			await expectPage(finder).toBeDisabled({ timeout: 3000 });
		} finally {
			pendingObject.resolve();
		}
		const alert = page.getByRole("alert").filter({ hasText: "Could not load graph. Reopen the graph to retry." });
		await alert.waitFor();
		await expectPage(finder).toBeDisabled();
		expect(dropReads).toBe(0);
		expect(await page.getByText("Loading graph…").count()).toBe(0);
		await page.getByRole("button", { name: "History" }).click();
		await page.getByText("Could not load every graph object; reopen the graph to retry").waitFor();
		expect(await page.locator("[data-node]").count()).toBe(0);
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.getByText("Reopen the graph to load its objects before saving").waitFor();
		expect(writes).toBe(0);
		fail = false;
		await page.getByRole("button", { name: "Graphs" }).click();
		await page.getByText("Two cities", { exact: true }).click();
		await page.locator('[data-node="City:2"]').waitFor();
		expect(await alert.count()).toBe(0);
		await expectPage(finder).toBeEnabled();
		expect(await dropObject()).toBe(true);
		await page.locator('[data-node="City:3"][aria-pressed="true"]').waitFor();
		expect(dropReads).toBe(1);
		await page.evaluate(() => window.dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		await page.waitForTimeout(100);
		expect(writes).toBe(1);
	} finally {
		await browser.close();
	}
});
