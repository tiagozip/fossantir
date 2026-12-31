import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("the shell new command clears the canvas without changing the saved graph", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const writes: string[] = [];
		await page.route("http://localhost:8907/**", (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.startsWith("/gotham/api/v1/graphs") && request.method() !== "GET") {
				writes.push(`${request.method()} ${path}`);
				return route.fulfill({ json: { data: { id: "g1" } } });
			}
			if (path === "/gotham/api/v1/graphs") return route.fulfill({ json: { data: [{ id: "g1", title: "Ports", nodes: [{ type: "City", pk: "1", x: 0, y: 0 }] }] } });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
		const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		await page.getByText("Ports", { exact: true }).click();
		await page.locator('[data-node="City:1"]').waitFor();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "new" })));
		await page.waitForFunction(() => document.querySelectorAll("[data-node]").length === 0);
		expect(writes).toEqual([]);
		await page.getByRole("button", { name: "History" }).click();
		await page.getByText("Started a new graph", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Graphs", exact: true }).click();
		expect(await page.getByText("Ports", { exact: true }).count()).toBe(1);
	} finally {
		await browser.close();
	}
});
