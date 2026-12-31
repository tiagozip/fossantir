import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

test("duplicate graph saves a new copy and leaves the original graph untouched", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		const posts: Record<string, unknown>[] = [];
		const updates: Record<string, unknown>[] = [];
		const updatePaths: string[] = [];
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path === "/gotham/api/v1/graphs" && request.method() === "GET") return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/graphs" && request.method() === "POST") {
				const body = request.postDataJSON();
				posts.push(body);
				return route.fulfill({ json: { id: `graph-${posts.length}`, ...body } });
			}
			if (path.startsWith("/gotham/api/v1/graphs/") && request.method() === "PUT") {
				updates.push(request.postDataJSON());
				updatePaths.push(path);
				return route.fulfill({ json: { id: path.split("/").pop(), ...request.postDataJSON() } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		const graphsButton = page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Graphs" });
		await graphsButton.click();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		let first = 0;
		while (posts.length === 0 && first < 5000) { await page.waitForTimeout(50); first += 50; }
		expect(posts).toHaveLength(1);
		expect(posts[0].title).toBe("Untitled graph");
		await page.getByRole("menuitem", { name: "Duplicate graph" }).click();
		await page.getByRole("button", { name: "History", exact: true }).click();
		await page.getByText("Duplicated Untitled graph as Untitled graph copy", { exact: false }).waitFor();
		expect(posts).toHaveLength(2);
		expect(posts[1].title).toBe("Untitled graph copy");
		expect((posts[1].nodes as unknown[]).length).toBe(1);
		await graphsButton.click();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		let waited = 0;
		while (updates.length === 0 && waited < 5000) { await page.waitForTimeout(50); waited += 50; }
		expect(updates[0].title).toBe("Untitled graph copy");
		expect(updatePaths).toEqual(["/gotham/api/v1/graphs/graph-2"]);
		expect(posts).toHaveLength(2);
	} finally {
		await browser.close();
	}
});
