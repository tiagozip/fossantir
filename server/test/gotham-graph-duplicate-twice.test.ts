import { expect, test } from "bun:test";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url);

const waitFor = async (read: () => number, target: number) => {
	for (let waited = 0; waited < 8000 && read() < target; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50));
	return read();
};

test("activating Duplicate graph twice in one tick saves a single copy", async () => {
	const bundle = await Bun.build({ entrypoints: [new URL("web/gotham/main.tsx", root).pathname], target: "browser", format: "iife", define: { "process.env.NODE_ENV": '"production"', "import.meta.url": "document.baseURI" } });
	const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))?.text();
	if (!js) throw new Error("Missing Graph bundle");
	const core = await Bun.file(new URL("node_modules/@blueprintjs/core/lib/css/blueprint.css", root)).text();
	const own = await bundle.outputs.find((output) => output.path.endsWith(".css"))?.text();
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width: 1157, height: 648 } });
		const posts: { title: string }[] = [];
		let failNext = false;
		await page.route("http://localhost:8907/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/graph") return route.fulfill({ contentType: "text/html", body: '<html class="bp6-dark"><head><meta charset="utf-8"></head><body class="bp6-dark"><div id="root"></div></body></html>' });
			if (path.endsWith("/objectTypes")) return route.fulfill({ json: { data: [{ apiName: "City", displayName: "City", primaryKey: "id", properties: {} }] } });
			if (path.endsWith("/objects/City/1")) return route.fulfill({ json: { __apiName: "City", __primaryKey: "1", __title: "Boston" } });
			if (path === "/gotham/api/v1/graphs" && request.method() === "GET") return route.fulfill({ json: { data: [] } });
			if (path === "/gotham/api/v1/graphs" && request.method() === "POST") {
				const body = request.postDataJSON() as { title: string };
				await new Promise((resolve) => setTimeout(resolve, 150));
				if (failNext) {
					failNext = false;
					return route.fulfill({ status: 503, json: {} });
				}
				posts.push(body);
				return route.fulfill({ json: { id: `graph-${posts.length}`, ...body } });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://localhost:8907/workspace/graph");
		await page.evaluate(() => localStorage.setItem("gotham.workspace", JSON.stringify([{ type: "City", pk: "1" }])));
		await page.addStyleTag({ content: `${core}\n${own}` });
		await page.addScriptTag({ content: js });
		await page.locator('[data-node="City:1"]').waitFor();
		await page.getByRole("navigation", { name: "Helpers" }).getByRole("button", { name: "Graphs" }).click();
		await page.evaluate(() => dispatchEvent(new CustomEvent("gotham:command", { detail: "save" })));
		expect(await waitFor(() => posts.length, 1)).toBe(1);
		const duplicate = page.getByRole("menuitem", { name: "Duplicate graph" });
		await duplicate.evaluate((element) => {
			(element as HTMLElement).click();
			(element as HTMLElement).click();
		});
		expect(await waitFor(() => posts.length, 2)).toBe(2);
		await page.waitForTimeout(600);
		expect(posts.map((post) => post.title)).toEqual(["Untitled graph", "Untitled graph copy"]);

		failNext = true;
		await duplicate.evaluate((element) => (element as HTMLElement).click());
		await page.waitForTimeout(500);
		await duplicate.evaluate((element) => (element as HTMLElement).click());
		expect(await waitFor(() => posts.length, 3)).toBe(3);
		expect(posts[2].title).toBe("Untitled graph copy copy");
	} finally {
		await browser.close();
	}
}, 240_000);
